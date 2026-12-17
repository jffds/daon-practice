// 여러 사람의 별점과 리뷰를 Cloudflare D1에 저장하고 읽어요.
const PLACE_ID = /^\d{1,20}$/;
const CLIENT_ID = /^[0-9a-f-]{36}$/;

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
const fail = (message, status = 400) => json({ error: message }, status);

// 브라우저 번호는 그대로 저장하지 않아요.
async function hash(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function summaries(db, ids, client) {
  const marks = ids.map(() => "?").join(",");
  const { results } = await db
    .prepare(
      `SELECT place_id, AVG(score) AS average, COUNT(score) AS count, COUNT(review) AS reviews,
              MAX(CASE WHEN client = ? THEN score END) AS mine
       FROM feedback WHERE place_id IN (${marks}) GROUP BY place_id`
    )
    .bind(client, ...ids)
    .all();
  const places = Object.fromEntries(ids.map((id) => [id, { average: null, count: 0, reviews: 0, mine: null, latest: null }]));
  for (const { place_id, ...summary } of results) places[place_id] = { ...summary, latest: null };

  // 카드에 한 줄로 보여 줄 가장 최근 리뷰
  const { results: latest } = await db
    .prepare(
      `SELECT place_id, name, review FROM (
         SELECT place_id, name, review, ROW_NUMBER() OVER (PARTITION BY place_id ORDER BY updated_at DESC) AS n
         FROM feedback WHERE review IS NOT NULL AND place_id IN (${marks})
       ) WHERE n = 1`
    )
    .bind(...ids)
    .all();
  for (const { place_id, name, review } of latest) places[place_id].latest = { name, review };
  return places;
}

async function reviewList(db, id, client) {
  // 내 리뷰를 먼저, 나머지는 최신순으로 보여 줘요.
  const { results } = await db
    .prepare(
      `SELECT review, name, score, updated_at AS updatedAt, client = ? AS mine
       FROM feedback WHERE place_id = ? AND review IS NOT NULL
       ORDER BY mine DESC, updated_at DESC LIMIT 30`
    )
    .bind(client, id)
    .all();
  return results.map((row) => ({ ...row, mine: Boolean(row.mine) }));
}

// score나 review가 없으면 그대로 두고, null이면 지워요.
async function save(db, id, client, { score, review, name }) {
  const hasScore = score !== undefined;
  const hasReview = review !== undefined;
  await db.batch([
    db
      .prepare(
        `INSERT INTO feedback (place_id, client, score, review, updated_at, name) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (place_id, client) DO UPDATE SET
           score = CASE WHEN ? THEN excluded.score ELSE score END,
           review = CASE WHEN ? THEN excluded.review ELSE review END,
           name = CASE WHEN ? THEN excluded.name ELSE name END,
           updated_at = excluded.updated_at`
      )
      .bind(id, client, score ?? null, review ?? null, new Date().toISOString(), name ?? null, hasScore ? 1 : 0, hasReview ? 1 : 0, hasReview ? 1 : 0),
    db.prepare("DELETE FROM feedback WHERE place_id = ? AND client = ? AND score IS NULL AND review IS NULL").bind(id, client),
  ]);
}

export async function handleFeedback(request, db) {
  const url = new URL(request.url);
  const rawClient = request.headers.get("x-client-id") || "";
  if (!CLIENT_ID.test(rawClient)) return fail("브라우저 번호가 올바르지 않아요.");
  const client = await hash(rawClient);

  if (request.method === "GET" && url.pathname === "/api/feedback") {
    const ids = (url.searchParams.get("ids") || "").split(",");
    if (ids.length > 45 || !ids.every((id) => PLACE_ID.test(id))) return fail("가게 번호가 올바르지 않아요.");
    return json({ places: await summaries(db, ids, client) });
  }

  if (request.method === "GET" && url.pathname === "/api/reviews") {
    const id = url.searchParams.get("id") || "";
    if (!PLACE_ID.test(id)) return fail("가게 번호가 올바르지 않아요.");
    return json({ reviews: await reviewList(db, id, client) });
  }

  if (request.method === "PUT" && url.pathname === "/api/feedback") {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.id !== "string" || !PLACE_ID.test(body.id)) return fail("저장할 내용이 올바르지 않아요.");
    const { id, score } = body;
    let { review } = body;
    if (score !== undefined && score !== null && !(Number.isInteger(score) && score >= 1 && score <= 5)) {
      return fail("별점은 1점부터 5점까지예요.");
    }
    if (review !== undefined && review !== null) {
      if (typeof review !== "string") return fail("리뷰가 올바르지 않아요.");
      review = review.trim() || null;
      if (review && review.length > 200) return fail("리뷰는 200자까지 쓸 수 있어요.");
    }
    // 이름은 리뷰와 함께만 저장하고, 리뷰를 지우면 같이 지워요.
    let name = null;
    if (review && body.name !== undefined && body.name !== null) {
      if (typeof body.name !== "string") return fail("이름이 올바르지 않아요.");
      name = body.name.trim() || null;
      if (name && name.length > 20) return fail("이름은 20자까지 쓸 수 있어요.");
    }
    if (score === undefined && review === undefined) return fail("저장할 내용이 없어요.");
    await save(db, id, client, { score, review, name });
    return json({ place: (await summaries(db, [id], client))[id] });
  }

  return fail("없는 주소예요.", 404);
}
