// Cloudflare Workers용 입구. 화면 파일은 public 폴더에서 자동으로 나가요.
import api from "./api.js";
import { handleFeedback } from "./reviews.js";

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    // 한 사람(IP)이 너무 많이 요청하면 잠시 막아요.
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const { success } = await env.LIMITER.limit({ key: ip });
    if (!success) return json({ error: "요청이 너무 많아요. 1분 뒤에 다시 해 주세요." }, 429);

    if (url.pathname === "/api/feedback" || url.pathname === "/api/reviews") {
      try {
        return await handleFeedback(request, env.DB);
      } catch {
        return json({ error: "별점과 리뷰를 처리하지 못했어요." }, 500);
      }
    }

    const { handleApi, UserError } = api.createApi((name) => env[name] || "");
    try {
      return json(await handleApi(url));
    } catch (error) {
      if (error instanceof UserError) return json({ error: error.message }, error.status);
      return json({ error: "서버에서 문제가 생겼어요." }, 500);
    }
  },
};
