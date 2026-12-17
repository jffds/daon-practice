const CATEGORIES = ["전체", "한식", "중식", "일식", "양식", "분식", "치킨", "카페", "기타"];
const ICONS = { 전체: "🍽️", 한식: "🍚", 중식: "🥟", 일식: "🍣", 양식: "🍝", 분식: "🍜", 치킨: "🍗", 카페: "☕", 기타: "🍴" };
const RADII = [
  { label: "500m", value: 500 },
  { label: "1km", value: 1000 },
  { label: "3km", value: 3000 },
];

// position은 검색 중심, origin은 길찾기 출발지(내 위치 또는 입력한 곳)예요.
const state = { position: null, origin: null, radius: 1000, category: "전체", sort: "distance", places: [], summaries: {} };
let searchCount = 0;
let locationCount = 0;

const $ = (id) => document.getElementById(id);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(id, message, isError = false) {
  $(id).textContent = message;
  $(id).classList.toggle("error", isError);
}

// "음식점 > 한식 > 국밥" → "한식"
function kindOf(place) {
  const kind = place.category.split(">")[1]?.trim();
  if (kind === "카페") return "카페";
  return CATEGORIES.includes(kind) ? kind : "기타";
}
const detailOf = (place) => place.category.split(">").at(-1).trim();

async function getJson(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "서버에 연결하지 못했어요.");
  return data;
}

// 지도: 키가 있을 때만 카카오 지도를 불러와요.
let map = null;
let infoWindow = null;
let markers = new Map();
let mapLoading = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = element("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error("지도를 불러오지 못했어요. JavaScript 키와 SDK 도메인 등록을 확인해 주세요."));
    };
    document.head.append(script);
  });
}

function loadMapSdk() {
  mapLoading ??= (async () => {
    if (!window.kakao?.maps) {
      const { mapKey } = await getJson("/api/config");
      if (!mapKey) throw new Error("지도를 보려면 .env 파일에 KAKAO_JS_KEY를 넣어 주세요.");
      await loadScript(`https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=${encodeURIComponent(mapKey)}`);
    }
    await new Promise((resolve) => window.kakao.maps.load(resolve));
  })().catch((error) => {
    mapLoading = null; // 다음 검색 때 다시 시도해요.
    throw error;
  });
  return mapLoading;
}

const latLng = ({ x, y }) => new kakao.maps.LatLng(y, x);

function svgImage(svg, width, height, x, y) {
  return new kakao.maps.MarkerImage(`data:image/svg+xml,${encodeURIComponent(svg)}`, new kakao.maps.Size(width, height), {
    offset: new kakao.maps.Point(x, y),
  });
}

// 음식 종류 그림이 들어간 주황색 핀
const pinImage = (kind) =>
  svgImage(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="40"><path d="M16 39C9 30 2 24 2 16a14 14 0 1 1 28 0c0 8-7 14-14 23z" fill="#ff7a21" stroke="white" stroke-width="2"/><circle cx="16" cy="16" r="10" fill="white"/><text x="16" y="21" font-size="13" text-anchor="middle">${ICONS[kind]}</text></svg>`,
    32, 40, 16, 40
  );

// 출발지는 파란 점으로 가게 핀과 구분해요.
const myPinImage = () =>
  svgImage('<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="8" fill="#2563eb" stroke="white" stroke-width="3"/></svg>', 22, 22, 11, 11);

async function showMap() {
  const current = searchCount;
  try {
    await loadMapSdk();
  } catch (error) {
    setStatus("mapStatus", error.message, true);
    return;
  }
  if (current !== searchCount) return;
  setStatus("mapStatus", "");
  $("map").hidden = false;

  const center = latLng(state.position);
  if (!map) {
    map = new kakao.maps.Map($("map"), { center, level: 4 });
    infoWindow = new kakao.maps.InfoWindow({ removable: true });
    kakao.maps.event.addListener(map, "dragend", () => ($("research").hidden = false));
  }
  clearMarkers();

  const bounds = new kakao.maps.LatLngBounds();
  bounds.extend(center);
  markers.set("me", new kakao.maps.Marker({ map, position: latLng(state.origin), title: "출발지", image: myPinImage() }));

  for (const place of state.places) {
    const position = latLng(place);
    const marker = new kakao.maps.Marker({ map, position, title: place.name, image: pinImage(kindOf(place)) });
    kakao.maps.event.addListener(marker, "click", () => select(place, true));
    markers.set(place.id, marker);
    bounds.extend(position);
  }

  if (state.places.length) map.setBounds(bounds);
  else map.setCenter(center);
}

function clearMarkers() {
  markers.forEach((marker) => marker.setMap(null));
  markers = new Map();
  infoWindow?.close();
}

function select(place, fromMap) {
  const item = $("list").querySelector(`[data-id="${CSS.escape(place.id)}"]`);
  $("list").querySelector(".selected")?.classList.remove("selected");
  item?.classList.add("selected");

  if (fromMap) item?.scrollIntoView({ behavior: "smooth", block: "start" });
  const marker = markers.get(place.id);
  if (!marker) return;
  infoWindow.setContent(element("div", "pin-label", place.name));
  infoWindow.open(map, marker);
  map.panTo(marker.getPosition());
}

// 길찾기: 출발지에서 고른 가게까지
let destination = null;
let routeLines = [];
let routeCount = 0;

const minutes = (seconds) => {
  const total = Math.max(1, Math.round(seconds / 60));
  return total < 60 ? `${total}분` : `${Math.floor(total / 60)}시간 ${total % 60}분`;
};
const length = (meters) => (meters < 1000 ? `${meters}m` : `${(meters / 1000).toFixed(1)}km`);
const TRANSIT_NAMES = { BUS: "버스", SUBWAY: "지하철", BUS_AND_SUBWAY: "버스+지하철" };

function clearRoute() {
  routeCount++;
  routeLines.forEach((line) => line.setMap(null));
  routeLines = [];
  $("routeOptions").replaceChildren();
  $("routeSteps").replaceChildren();
  setStatus("routeStatus", "");
}

function closeRoute() {
  destination = null;
  clearRoute();
  $("route").hidden = true;
}

// 주소에서 구분 기호로 쓰는 글자는 이름에서 빼요.
const linkPoint = (name, { x, y }) => `${encodeURIComponent(name.replace(/[,\/]/g, " "))},${y},${x}`;

function openRoute(place) {
  destination = place;
  $("route").hidden = false;
  $("routeTitle").textContent = `내 위치 → ${place.name}`;
  $("routeCar").href = `https://map.kakao.com/link/by/car/${linkPoint("출발", state.origin)}/${linkPoint(place.name, place)}`;
  select(place, false);
  showRoute("walk");
  $("route").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function showRoute(mode) {
  clearRoute();
  const current = routeCount;
  $("routeModes").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  setStatus("routeStatus", "경로를 찾는 중이에요…");
  const params = new URLSearchParams({
    mode,
    sx: state.origin.x,
    sy: state.origin.y,
    ex: destination.x,
    ey: destination.y,
  });
  try {
    const { routes } = await getJson(`/api/route?${params}`);
    if (current !== routeCount) return;
    if (routes.length > 1) {
      $("routeOptions").append(
        ...routes.map((route, index) => {
          const button = element("button", "", `${TRANSIT_NAMES[route.type] || "경로"} ${minutes(route.time)}`);
          button.type = "button";
          button.addEventListener("click", () => drawRoute(routes, index));
          return button;
        })
      );
    }
    drawRoute(routes, 0);
  } catch (error) {
    if (current !== routeCount) return;
    setStatus("routeStatus", error.message, true);
  }
}

function drawRoute(routes, index) {
  const route = routes[index];
  [...$("routeOptions").children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
  const parts = [minutes(route.time), length(route.distance)];
  if (route.fare) parts.push(`${route.fare.toLocaleString("ko-KR")}원`);
  if (route.transfers !== undefined) parts.push(`환승 ${route.transfers}번`);
  setStatus("routeStatus", parts.join(" · "));
  $("routeSteps").replaceChildren(...route.steps.filter((s) => s.guidance).map((s) => element("li", "", s.guidance)));

  routeLines.forEach((line) => line.setMap(null));
  routeLines = [];
  if (!map) return; // 지도 키가 없어도 안내 글은 보여요.
  const bounds = new kakao.maps.LatLngBounds();
  for (const step of route.steps) {
    const path = step.path.map(([x, y]) => latLng({ x, y }));
    if (!path.length) continue;
    path.forEach((point) => bounds.extend(point));
    routeLines.push(new kakao.maps.Polyline({ map, path, strokeWeight: 6, strokeColor: "#2563eb", strokeOpacity: 0.85 }));
  }
  if (routeLines.length) map.setBounds(bounds);
}

// 사진: 화면에 보이는 카드만 검색해요.
const photoCache = new Map();
const photoTimes = [];
const PHOTOS_PER_MINUTE = 30; // 요청 제한(1분 60번)의 절반만 사진에 써요.

const photoObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      photoObserver.unobserve(entry.target);
      loadPhotos(entry.target);
    }
  },
  { root: $("sheet"), rootMargin: "80px" }
);

function photoNote(box, text, retry) {
  box.classList.add("empty");
  const note = element("p", "note", text);
  box.replaceChildren(note);
  if (retry) {
    const button = element("button", "", "다시 보기");
    button.type = "button";
    button.addEventListener("click", retry);
    box.append(button);
  }
}

async function loadPhotos(box) {
  const place = state.places.find((p) => p.id === box.dataset.photos);
  if (!place || !box.isConnected) return;
  const retry = () => {
    box.classList.remove("empty");
    box.replaceChildren();
    loadPhotos(box);
  };

  if (!photoCache.has(place.id)) {
    const now = Date.now();
    while (photoTimes.length && now - photoTimes[0] > 60000) photoTimes.shift();
    if (photoTimes.length >= PHOTOS_PER_MINUTE) {
      photoNote(box, "사진 요청이 많아 잠시 쉬어요.", retry);
      return;
    }
    photoTimes.push(now);
    const params = new URLSearchParams({ name: place.name, address: place.address });
    try {
      photoCache.set(place.id, (await getJson(`/api/photos?${params}`)).photos);
    } catch (error) {
      photoNote(box, error.message, retry);
      return;
    }
  }
  showPhotos(box, place, photoCache.get(place.id));
}

function showPhotos(box, place, photos) {
  if (!photos.length) {
    photoNote(box, "사진 없음");
    return;
  }
  box.replaceChildren(
    ...photos.map((photo, index) => {
      const link = element("a");
      link.href = photo.page;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const image = element("img");
      image.referrerPolicy = "no-referrer";
      image.alt = `${place.name} 검색 사진 ${index + 1} (출처: ${photo.site})`;
      image.addEventListener("error", () => link.remove());
      image.src = photo.thumb;
      link.append(image, element("span", "", photo.site));
      return link;
    })
  );
}

// 별점과 리뷰: 서버에 저장해서 여러 사람의 평균을 보여 줘요.
const CLIENT_KEY = "matjip-client";
const NAME_KEY = "matjip-name";
const feedbackViews = new Map();
let fallbackClient = null;

// 마지막에 적은 이름을 기억해요.
function savedName() {
  try {
    return localStorage.getItem(NAME_KEY) || "";
  } catch {
    return "";
  }
}

function rememberName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // 기억하지 못해도 리뷰 저장은 계속해요.
  }
}

// 내 별점·리뷰를 알아보는 임의 번호예요.
function clientId() {
  try {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) localStorage.setItem(CLIENT_KEY, (id = crypto.randomUUID()));
    return id;
  } catch {
    return (fallbackClient ??= crypto.randomUUID());
  }
}

async function feedbackRequest(url, body) {
  const options = { headers: { "x-client-id": clientId() } };
  if (body) {
    options.method = "PUT";
    options.headers["content-type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "별점 서버에 연결하지 못했어요.");
  return data;
}

async function loadSummaries() {
  const current = searchCount;
  const ids = state.places.map((place) => place.id);
  if (!ids.length) return;
  try {
    const { places } = await feedbackRequest(`/api/feedback?ids=${ids.join(",")}`);
    if (current !== searchCount) return;
    ids.forEach((id) => feedbackViews.get(id)?.show(places[id]));
    applySort();
  } catch (error) {
    if (current !== searchCount) return;
    ids.forEach((id) => feedbackViews.get(id)?.fail(error.message));
  }
}

function applySort() {
  const average = (p) => state.summaries[p.id]?.average ?? 0;
  const count = (p) => state.summaries[p.id]?.count ?? 0;
  const sorted = [...state.places].sort((a, b) =>
    state.sort === "rating" ? average(b) - average(a) || count(b) - count(a) || a.distance - b.distance : a.distance - b.distance
  );
  const items = new Map([...$("list").children].map((item) => [item.dataset.id, item]));
  $("list").append(...sorted.map((place) => items.get(place.id)));
}

// 카드 한 장에 평점, 최근 리뷰, 내 별점, 리뷰 목록을 만들어요.
function feedbackParts(place) {
  const rating = element("div", "rating", "평점을 불러오는 중…");
  const preview = element("button", "preview");
  preview.type = "button";
  preview.hidden = true;
  const toggle = element("button", "", "★ 별점·리뷰");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  const detail = element("div", "detail");
  detail.hidden = true;
  const stars = element("div", "mystars");
  const panel = element("div", "reviews");
  const message = element("p", "note");
  message.setAttribute("role", "status");
  detail.append(stars, panel, message);

  let summary = { average: null, count: 0, reviews: 0, mine: null, latest: null };
  let busy = false;

  const drawStars = () => {
    const buttons = [1, 2, 3, 4, 5].map((score) => {
      const star = element("button", score <= summary.mine ? "on" : "", "★");
      star.type = "button";
      star.setAttribute("aria-label", `${place.name} ${score}점`);
      star.setAttribute("aria-pressed", String(score === summary.mine));
      star.addEventListener("click", () => saveScore(score));
      return star;
    });
    stars.replaceChildren(element("span", "label", "내 별점"), ...buttons);
    if (summary.mine) {
      const clear = element("button", "clear", "지우기");
      clear.type = "button";
      clear.addEventListener("click", () => saveScore(null));
      stars.append(clear);
    }
  };

  const drawRating = () => {
    const badge = element("span", summary.count ? "badge" : "badge none", summary.count ? summary.average.toFixed(1) : "–");
    const meter = element("span", "meter");
    meter.setAttribute("aria-hidden", "true");
    const fill = element("span", "", "★★★★★");
    fill.style.width = `${((summary.average || 0) / 5) * 100}%`;
    meter.append(fill);
    rating.replaceChildren(badge, meter, element("span", "", summary.count ? `평가 ${summary.count}명` : "아직 평가 없음"));
  };

  const show = (next) => {
    summary = next;
    state.summaries[place.id] = next;
    drawRating();
    drawStars();
    preview.hidden = !next.latest;
    preview.replaceChildren();
    if (next.latest) preview.append(element("b", "", `${next.latest.name || "방문자"} `), `“${next.latest.review}”`);
    toggle.textContent = next.reviews ? `★ 별점·리뷰 ${next.reviews}` : "★ 별점·리뷰";
    message.textContent = "";
  };

  // 서버가 저장했다고 답한 뒤에만 화면을 바꿔요.
  async function send(change) {
    if (busy) return false;
    busy = true;
    message.textContent = "저장하는 중이에요…";
    try {
      show((await feedbackRequest("/api/feedback", { id: place.id, ...change })).place);
      return true;
    } catch (error) {
      message.textContent = error.message;
      return false;
    } finally {
      busy = false;
    }
  }

  async function saveScore(score) {
    if (await send({ score })) loadReviews();
  }

  async function loadReviews() {
    try {
      const { reviews } = await feedbackRequest(`/api/reviews?id=${place.id}`);
      drawReviews(reviews);
    } catch (error) {
      panel.replaceChildren(element("p", "note", error.message));
    }
  }

  function drawReviews(reviews) {
    const mine = reviews.find((review) => review.mine);
    const form = element("form");
    const nameInput = element("input");
    nameInput.maxLength = 20;
    nameInput.value = mine ? mine.name || "" : savedName();
    nameInput.placeholder = "이름 (선택, 실명 말고 별명을 권해요)";
    nameInput.setAttribute("aria-label", `${place.name} 리뷰에 남길 이름`);
    const input = element("textarea");
    input.maxLength = 200;
    input.rows = 3;
    input.value = mine?.review || "";
    input.placeholder = "리뷰를 남겨 주세요 (200자까지). 연락처는 적지 마세요.";
    input.setAttribute("aria-label", `${place.name} 리뷰`);
    const save = element("button", "", mine ? "리뷰 고치기" : "리뷰 남기기");
    save.type = "submit";
    form.append(nameInput, input, save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const review = input.value.trim();
      if (!review) {
        message.textContent = "리뷰 내용을 적어 주세요.";
        return;
      }
      const name = nameInput.value.trim();
      if (await send({ review, name })) {
        rememberName(name);
        loadReviews();
      }
    });
    if (mine) {
      const remove = element("button", "", "내 리뷰 지우기");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (await send({ review: null })) loadReviews();
      });
      form.append(remove);
    }

    const list = reviews.map((review) => {
      const entry = element("div", "review");
      const when = new Date(review.updatedAt).toLocaleDateString("ko-KR");
      const who = (review.name || "방문자") + (review.mine ? " (나)" : "");
      const score = review.score ? ` · ★${review.score}` : "";
      entry.append(element("div", "note", `${who}${score} · ${when}`), element("p", "", review.review));
      return entry;
    });
    if (!list.length) list.push(element("p", "note", "아직 리뷰가 없어요."));
    panel.replaceChildren(form, ...list);
  }

  const open = (visible) => {
    detail.hidden = !visible;
    toggle.setAttribute("aria-expanded", String(visible));
    if (visible) loadReviews();
  };
  toggle.addEventListener("click", () => open(detail.hidden));
  preview.addEventListener("click", () => open(true));

  drawStars();
  feedbackViews.set(place.id, { show, fail: (text) => (rating.textContent = text) });
  return { rating, preview, toggle, detail };
}

function card(place) {
  const item = element("li");
  item.dataset.id = place.id;

  const title = element("button", "title", place.name);
  title.type = "button";
  title.addEventListener("click", () => select(place, false));

  const meta = element("div", "meta");
  meta.append(element("b", "", `${ICONS[kindOf(place)]} ${detailOf(place)}`), ` · ${length(place.distance)} · ${place.address}`);

  const photos = element("div", "photos");
  photos.dataset.photos = place.id;

  const { rating, preview, toggle, detail } = feedbackParts(place);
  const go = element("button", "go", "➤ 길찾기");
  go.type = "button";
  go.addEventListener("click", () => openRoute(place));
  const actions = element("div", "actions");
  actions.append(toggle, go);

  item.append(title, rating, meta, photos, preview, actions, detail);
  photoObserver.observe(photos);
  return item;
}

function renderList() {
  feedbackViews.clear();
  photoObserver.disconnect();
  $("list").replaceChildren(...state.places.map(card));
}

async function search() {
  if (!state.position) return;
  const current = ++searchCount;
  state.places = [];
  state.summaries = {};
  $("research").hidden = true;
  closeRoute();
  renderList();
  clearMarkers();
  setStatus("listStatus", "가게를 찾는 중이에요…");

  const params = new URLSearchParams({
    x: state.position.x,
    y: state.position.y,
    radius: state.radius,
    category: state.category,
  });

  try {
    const data = await getJson(`/api/search?${params}`);
    if (current !== searchCount) return; // 더 새로운 검색이 있으면 버려요.
    state.places = data.places;
    $("sheet").scrollTop = 0;
    renderList();
    loadSummaries();
    showMap();
    setStatus(
      "listStatus",
      data.places.length ? `${state.category} ${data.places.length}곳` : "이 조건에 맞는 가게가 없어요. 반경을 넓혀 보세요."
    );
  } catch (error) {
    if (current !== searchCount) return;
    setStatus("listStatus", error.message, true);
  }
}

function setPosition(position, message) {
  state.position = position;
  state.origin = position;
  setStatus("locationStatus", message);
  search();
}

function locate() {
  const current = ++locationCount;
  if (!navigator.geolocation) {
    setStatus("locationStatus", "이 브라우저는 위치 확인을 지원하지 않아요. 동네 이름을 입력해 주세요.", true);
    return;
  }
  setStatus("locationStatus", "위치를 확인하는 중이에요…");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      if (current !== locationCount) return;
      setPosition(
        { x: coords.longitude, y: coords.latitude },
        `현재 위치를 확인했어요. (오차 약 ${Math.round(coords.accuracy)}m)`
      );
    },
    (error) => {
      if (current !== locationCount) return;
      const reason = error.code === error.PERMISSION_DENIED ? "위치 권한이 거부됐어요." : "위치를 확인하지 못했어요.";
      setStatus("locationStatus", `${reason} 동네 이름을 검색해 주세요.`, true);
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

async function findPlace(event) {
  event.preventDefault();
  const query = $("place").value.trim();
  if (!query) {
    setStatus("locationStatus", "동네 이름이나 주소를 입력해 주세요.", true);
    return;
  }
  const current = ++locationCount;
  setStatus("locationStatus", "찾는 중이에요…");
  try {
    const found = await getJson(`/api/geocode?${new URLSearchParams({ query })}`);
    if (current !== locationCount) return;
    setPosition({ x: found.x, y: found.y }, `'${found.name}' 기준으로 찾아요.`);
  } catch (error) {
    if (current !== locationCount) return;
    setStatus("locationStatus", error.message, true);
  }
}

// 지도를 옮긴 곳에서 다시 찾아요. 길찾기 출발지는 그대로예요.
function searchHere() {
  const center = map.getCenter();
  state.position = { x: center.getLng(), y: center.getLat() };
  setStatus("locationStatus", "지도 가운데를 기준으로 찾아요.");
  search();
}

const categoryButtons = CATEGORIES.map((name) => {
  const button = element("button", "", `${ICONS[name]} ${name}`);
  button.type = "button";
  button.setAttribute("aria-pressed", String(state.category === name));
  button.addEventListener("click", () => {
    state.category = name;
    categoryButtons.forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
    search();
  });
  return button;
});
$("category").append(...categoryButtons);

$("radius").append(...RADII.map(({ label, value }) => new Option(label, value, false, value === state.radius)));
$("radius").addEventListener("change", () => {
  state.radius = Number($("radius").value);
  search();
});
$("sort").addEventListener("change", () => {
  state.sort = $("sort").value;
  applySort();
});
$("routeModes").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => showRoute(b.dataset.mode)));
$("routeClose").addEventListener("click", closeRoute);
$("locate").addEventListener("click", locate);
$("research").addEventListener("click", searchHere);
$("manual").addEventListener("submit", findPlace);
$("clearPlace").addEventListener("click", () => {
  $("place").value = "";
  $("place").focus();
});
window.addEventListener("resize", () => map?.relayout());
