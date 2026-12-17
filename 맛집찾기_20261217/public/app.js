const CATEGORIES = ["전체", "한식", "중식", "일식", "양식", "분식", "치킨", "카페", "기타"];
const RADII = [
  { label: "500m", value: 500 },
  { label: "1km", value: 1000 },
  { label: "3km", value: 3000 },
];
const STORAGE_KEY = "matjip-ratings";

const state = { position: null, radius: 1000, category: "전체", places: [] };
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

async function showMap() {
  const current = searchCount;
  try {
    await loadMapSdk();
  } catch (error) {
    setStatus("mapStatus", error.message);
    return;
  }
  if (current !== searchCount) return;
  setStatus("mapStatus", "");
  $("map").hidden = false;

  const center = latLng(state.position);
  if (!map) {
    map = new kakao.maps.Map($("map"), { center, level: 4 });
    infoWindow = new kakao.maps.InfoWindow({ removable: true });
  }
  clearMarkers();

  const bounds = new kakao.maps.LatLngBounds();
  bounds.extend(center);
  markers.set("me", new kakao.maps.Marker({ map, position: center, title: "내 위치", image: myPinImage() }));

  for (const place of state.places) {
    const position = latLng(place);
    const marker = new kakao.maps.Marker({ map, position, title: place.name });
    kakao.maps.event.addListener(marker, "click", () => select(place, true));
    markers.set(place.id, marker);
    bounds.extend(position);
  }

  if (state.places.length) map.setBounds(bounds);
  else map.setCenter(center);
}

// 내 위치는 파란 점으로 가게 핀과 구분해요.
function myPinImage() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="8" fill="#2563eb" stroke="white" stroke-width="3"/></svg>';
  return new kakao.maps.MarkerImage(`data:image/svg+xml,${encodeURIComponent(svg)}`, new kakao.maps.Size(22, 22), {
    offset: new kakao.maps.Point(11, 11),
  });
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

  const marker = markers.get(place.id);
  if (!marker) return;
  infoWindow.setContent(element("div", "pin-label", place.name));
  infoWindow.open(map, marker);
  map.panTo(marker.getPosition());
  (fromMap ? item : $("map"))?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// 길찾기: 내 위치에서 고른 가게까지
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
  $("routeCar").href = `https://map.kakao.com/link/by/car/${linkPoint("출발", state.position)}/${linkPoint(place.name, place)}`;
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
    sx: state.position.x,
    sy: state.position.y,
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

// 별점: 가게 번호와 점수만 저장해요.
function loadRatings() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveRating(placeId, score) {
  const ratings = loadRatings();
  if (score) ratings[placeId] = score;
  else delete ratings[placeId];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ratings));
    return true;
  } catch {
    return false;
  }
}

function starRow(place) {
  const row = element("div", "stars");
  const score = loadRatings()[place.id] || 0;

  const rate = (next) => {
    if (!saveRating(place.id, next)) {
      setStatus("listStatus", "별점을 저장하지 못했어요. 브라우저 저장소 설정을 확인해 주세요.", true);
      return;
    }
    const fresh = starRow(place);
    row.replaceWith(fresh);
    fresh.querySelectorAll("button")[Math.max(next - 1, 0)].focus();
  };

  for (let i = 1; i <= 5; i++) {
    const star = element("button", i <= score ? "on" : "", "★");
    star.type = "button";
    star.setAttribute("aria-label", `${place.name} ${i}점`);
    star.setAttribute("aria-pressed", String(i === score));
    star.addEventListener("click", () => rate(i));
    row.append(star);
  }

  if (score) {
    const clear = element("button", "clear", "지우기");
    clear.type = "button";
    clear.addEventListener("click", () => rate(0));
    row.append(clear);
  }
  return row;
}

function renderList() {
  $("list").replaceChildren(
    ...state.places.map((place) => {
      const item = element("li");
      item.dataset.id = place.id;
      const head = element("div", "name");
      const title = element("button", "", place.name);
      title.type = "button";
      title.addEventListener("click", () => select(place, false));
      head.append(title, element("span", "distance", `${place.distance}m`));
      const go = element("button", "go", "길찾기");
      go.type = "button";
      go.addEventListener("click", () => openRoute(place));
      item.append(head, element("div", "meta", place.category), element("div", "meta", place.address), starRow(place), go);
      return item;
    })
  );
}

async function getJson(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "서버에 연결하지 못했어요.");
  return data;
}

async function search() {
  if (!state.position) return;
  const current = ++searchCount;
  state.places = [];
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
    renderList();
    showMap();
    setStatus(
      "listStatus",
      data.places.length ? `${state.category} ${data.places.length}곳을 가까운 순으로 보여 줘요.` : "이 조건에 맞는 가게가 없어요. 거리를 넓혀 보세요."
    );
  } catch (error) {
    if (current !== searchCount) return;
    setStatus("listStatus", error.message, true);
  }
}

function setPosition(position, message) {
  state.position = position;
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
      setStatus("locationStatus", `${reason} 동네 이름을 입력해 주세요.`, true);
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

function chips(containerId, items, key) {
  const buttons = items.map(({ label, value }) => {
    const button = element("button", "", label);
    button.type = "button";
    button.setAttribute("aria-pressed", String(state[key] === value));
    button.addEventListener("click", () => {
      state[key] = value;
      buttons.forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
      search();
    });
    return button;
  });
  $(containerId).append(...buttons);
}

chips("radius", RADII, "radius");
chips("category", CATEGORIES.map((name) => ({ label: name, value: name })), "category");
$("routeModes").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => showRoute(b.dataset.mode)));
$("routeClose").addEventListener("click", closeRoute);
$("locate").addEventListener("click", locate);
$("manual").addEventListener("submit", findPlace);
