# 요즘 뜨는 레포

요즘 인기 있는 GitHub 레포를 두 가지 순위로 110개씩 보여주는 페이지. 매일 아침 갱신되고, 주제별로 골라 볼 수 있다.

- **30일 급상승**: 30일 동안 스타가 가장 많이 늘어난 레포
- **30일 신규**: 30일 안에 새로 생긴 레포, 스타순

전날과 비교해 새로 들어온 레포(NEW), 순위 변화(▲▼), 순위에서 빠진 레포와 그 이유도 보여준다.

**https://kooys.github.io/trending-repos/**

10위까지는 그림 카드로, 나머지는 한 줄 설명으로 나온다. 그림 카드를 누르면 무엇을 하는 레포인지, 어떻게 동작하는지, 무엇으로 만들었는지, 언제 쓰면 좋은지를 짧게 볼 수 있다.

## 동작 방식

[`daily.yml`](.github/workflows/daily.yml)이 하루에 한 번 아래 순서로 실행한다.

1. `npm run collect`: 후보 레포의 스타 수를 `data/radar.db`에 저장한다. 급상승 후보와 30일 전 스타 수는 [ClickHouse가 공개한 GitHub 이벤트 기록](https://ghe.clickhouse.tech/)에서 구하고, 직접 모은 기록이 30일 치 쌓인 레포는 그 기록을 쓴다.
2. `npm run lines`: 새로 들어온 레포에 한 줄 설명과 주제를 붙여 `lines.json`에 저장한다. 규칙은 [`prompts/lines.md`](prompts/lines.md)에 있다. 성인물과 유료 사이트 광고는 `제외`로 표시되어 페이지에 나오지 않는다. 쓴 모델과 다른 모델이 원문과 대조하고([`prompts/check.md`](prompts/check.md)), 통과하지 못한 설명은 올리지 않고 GitHub의 원래 소개를 보여준다. 그림 카드의 요약도 같은 검사를 거친다.
3. `npm run cards`: 10위 안에 처음 들어온 레포의 소개 문서와 폴더 구조를 읽고 카드를 만든다. 규칙은 [`prompts/card.md`](prompts/card.md)에 있다.
4. `npm run build`: 순위, 설명, 카드를 합쳐 `site/index.html`을 만든다.

설명, 주제, 그림은 Gemini가 만들어서 틀릴 수 있다. 마음에 안 드는 카드는 `notes.json`, 한 줄 설명은 `lines.json`의 항목을 지우면 다음 실행 때 다시 만들어진다.

## 로컬에서 실행

Node 22.9 이상과 로그인된 [GitHub CLI](https://cli.github.com)가 필요하다. 카드를 만들려면 `.env`에 `GEMINI_API_KEY`를 넣는다.

```bash
npm run collect && npm run lines && npm run cards && npm run build
```
