// 검색·길찾기 공용 코드. 내 컴퓨터(server.js)와 Cloudflare(worker.js)가 함께 써요.
// env(이름)은 키 값을 돌려주는 함수예요.
function createApi(env) {
  const FOOD = "FD6"; // 카카오 '음식점' 코드
  const CAFE = "CE7"; // 카카오 '카페' 코드
  const NAMED = ["한식", "중식", "일식", "양식", "분식", "치킨"];
  const CATEGORIES = ["전체", ...NAMED, "카페", "기타"];
  class UserError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  function kakao(endpoint, params) {
    return kakaoGet(`https://dapi.kakao.com/v2/local/search/${endpoint}.json?${new URLSearchParams(params)}`);
  }

  async function kakaoGet(url) {
    const key = env("KAKAO_REST_API_KEY");
    if (!key) throw new UserError(503, "카카오 API 키가 아직 없어요. 서버에 키를 등록해 주세요.");
    let response;
    try {
      response = await fetch(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(8000) });
    } catch {
      throw new UserError(502, "카카오에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.");
    }
    if (response.status === 401 || response.status === 403) {
      throw new UserError(502, "카카오가 키를 거절했어요. REST API 키와 카카오맵 사용 설정을 확인해 주세요.");
    }
    if (response.status === 429) throw new UserError(429, "오늘 쓸 수 있는 카카오 호출 횟수를 넘었어요.");
    if (!response.ok) throw new UserError(502, `카카오 요청에 실패했어요. (${response.status})`);
    return response.json();
  }

  // 음식 종류 이름: "음식점 > 한식 > 국밥" → "한식"
  function kindOf(doc) {
    if (doc.category_group_code === CAFE) return "카페";
    return (doc.category_name || "").split(">")[1]?.trim() || "";
  }

  async function searchPlaces({ x, y, radius, category }) {
    const base = { x, y, radius, sort: "distance", size: 15 };
    let endpoint = "category";
    if (category === "카페") base.category_group_code = CAFE;
    else base.category_group_code = FOOD;
    if (NAMED.includes(category)) {
      endpoint = "keyword";
      base.query = category;
    }

    const docs = [];
    for (let page = 1; page <= 3; page++) {
      const data = await kakao(endpoint, { ...base, page });
      docs.push(...data.documents);
      if (data.meta.is_end) break;
    }

    return docs
      .filter((doc) => {
        if (NAMED.includes(category)) return kindOf(doc) === category;
        if (category === "기타") return !NAMED.includes(kindOf(doc));
        return true;
      })
      .map((doc) => ({
        id: doc.id,
        name: doc.place_name,
        category: doc.category_name,
        address: doc.road_address_name || doc.address_name,
        distance: Number(doc.distance),
        x: Number(doc.x),
        y: Number(doc.y),
      }));
  }

  const ROUTE_MODES = ["walk", "publictraffic", "bicycle"];
  const NO_ROUTE = "이 구간의 경로를 찾지 못했어요. 다른 이동 방법을 골라 보세요.";

  const toStep = (step) => ({
    guidance: step.properties?.guidance || "",
    path: step.path?.points || [],
  });

  async function findRoutes(mode, { sx, sy, ex, ey }) {
    const params = new URLSearchParams({ start_x: sx, start_y: sy, end_x: ex, end_y: ey });
    const data = await kakaoGet(`https://dapi.kakao.com/v2/routing/${mode}?${params}`);
    if (data.status !== "OK") throw new UserError(404, NO_ROUTE);

    if (mode === "publictraffic") {
      return (data.routes || []).slice(0, 3).map(({ properties, steps }) => ({
        type: properties.type,
        time: properties.totalTime,
        distance: properties.totalDistance,
        transfers: properties.transfers,
        fare: properties.fare?.value,
        steps: steps.map(toStep),
      }));
    }
    const { properties, legs } = data.route;
    return [{ time: properties.totalTime, distance: properties.totalDistance, steps: legs.flatMap((leg) => leg.steps).map(toStep) }];
  }

  async function geocode(query) {
    for (const endpoint of ["address", "keyword"]) {
      const data = await kakao(endpoint, { query, size: 1 });
      const doc = data.documents[0];
      if (doc) return { x: Number(doc.x), y: Number(doc.y), name: doc.place_name || doc.address_name };
    }
    throw new UserError(404, "그 곳을 찾지 못했어요. 다른 이름으로 입력해 주세요.");
  }

  // 웹 이미지 검색 결과라서 실제 그 가게 사진이 아닐 수 있어요.
  async function findPhotos(name, address) {
    const area = address.split(" ").slice(1, 3).filter((word) => /[시군구읍면동]$/.test(word)).join(" ");
    const params = new URLSearchParams({ query: `${area} ${name}`.trim(), size: 3 });
    const data = await kakaoGet(`https://dapi.kakao.com/v2/search/image?${params}`);
    const isWeb = (link) => /^https?:\/\//.test(link || "");
    return data.documents
      .filter((doc) => isWeb(doc.thumbnail_url) && isWeb(doc.doc_url))
      .map((doc) => ({ thumb: doc.thumbnail_url, page: doc.doc_url, site: doc.display_sitename || "원본" }));
  }

  async function handleApi(url) {
    const params = url.searchParams;
    // 지도용 JavaScript 키만 보내요. REST API 키는 절대 보내지 않아요.
    if (url.pathname === "/api/config") return { mapKey: env("KAKAO_JS_KEY") };
    if (url.pathname === "/api/route") {
      const mode = params.get("mode");
      const point = Object.fromEntries(["sx", "sy", "ex", "ey"].map((k) => [k, Number(params.get(k) || NaN)]));
      const valid =
        ROUTE_MODES.includes(mode) &&
        Math.abs(point.sx) <= 180 && Math.abs(point.ex) <= 180 &&
        Math.abs(point.sy) <= 90 && Math.abs(point.ey) <= 90;
      if (!valid) throw new UserError(400, "길찾기 조건이 올바르지 않아요.");
      const routes = await findRoutes(mode, point);
      if (!routes.length) throw new UserError(404, NO_ROUTE);
      return { routes };
    }
    if (url.pathname === "/api/photos") {
      const name = (params.get("name") || "").trim();
      const address = (params.get("address") || "").trim();
      if (!name || name.length > 100 || address.length > 200) throw new UserError(400, "사진 검색 조건이 올바르지 않아요.");
      return { photos: await findPhotos(name, address) };
    }
    if (url.pathname === "/api/geocode") {
      const query = (params.get("query") || "").trim();
      if (!query || query.length > 100) throw new UserError(400, "동네 이름이나 주소를 100자 안으로 입력해 주세요.");
      return geocode(query);
    }
    if (url.pathname === "/api/search") {
      const x = Number(params.get("x") || NaN);
      const y = Number(params.get("y") || NaN);
      const radius = Number(params.get("radius"));
      const category = params.get("category");
      const valid = Math.abs(x) <= 180 && Math.abs(y) <= 90 && [500, 1000, 3000].includes(radius) && CATEGORIES.includes(category);
      if (!valid) throw new UserError(400, "검색 조건이 올바르지 않아요.");
      return { places: await searchPlaces({ x, y, radius, category }) };
    }
    throw new UserError(404, "없는 주소예요.");
  }

  return { handleApi, UserError };
}

module.exports = { createApi };
