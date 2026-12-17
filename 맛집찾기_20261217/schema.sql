-- 가게마다, 브라우저마다 한 줄씩 저장해요. 연락처는 받지 않아요.
CREATE TABLE IF NOT EXISTS feedback (
  place_id   TEXT NOT NULL,
  client     TEXT NOT NULL,  -- 브라우저의 임의 번호를 알아볼 수 없게 바꾼 값
  score      INTEGER CHECK (score BETWEEN 1 AND 5),
  review     TEXT CHECK (length(review) <= 200),
  updated_at TEXT NOT NULL,
  name       TEXT CHECK (length(name) <= 20),  -- 리뷰에 보여 줄 별명 (선택)
  PRIMARY KEY (place_id, client)
);
