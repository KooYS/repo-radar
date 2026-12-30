# 요즘 뜨는 레포

최근 30일 안에 생긴 GitHub 레포를 스타순으로 10개 보여주는 페이지. 매일 아침 갱신된다.

**https://kooys.github.io/repo-radar/**

카드를 누르면 무엇을 하는 레포인지, 어떻게 동작하는지, 무엇으로 만들었는지, 언제 쓰면 좋은지를 짧게 볼 수 있다.

## 동작 방식

[`daily.yml`](.github/workflows/daily.yml)이 하루에 한 번 아래 순서로 실행한다.

1. `npm run collect`: 후보 레포의 스타 수를 `data/radar.db`에 저장한다.
2. `npm run cards`: 10위 안에 처음 들어온 레포의 소개 문서와 폴더 구조를 읽고 카드를 만든다. 규칙은 [`prompts/card.md`](prompts/card.md)에 있다.
3. `npm run build`: 순위와 카드를 합쳐 `site/index.html`을 만든다.

요약과 그림은 Gemini가 만들어서 틀릴 수 있다. 마음에 안 드는 카드는 `notes.json`의 항목을 지우면 다음 실행 때 다시 만들어진다.

## 로컬에서 실행

Node 22.9 이상과 로그인된 [GitHub CLI](https://cli.github.com)가 필요하다. 카드를 만들려면 `.env`에 `GEMINI_API_KEY`를 넣는다.

```bash
npm run collect && npm run cards && npm run build
```
