# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/celebanh/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/celebanh/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot, prices every protocol that still records no token, ranks them by an implied launch value with a low–high range and a token-odds estimate, and gives each one a costed farm plan with an EV per hour. The value model is fitted on the protocols whose token already trades and validated with two held-out tests inside the program itself.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input _context/snapshot.json
# or, inside the grader: node main.ts            (reads /input/snapshot.json, writes /output)
```

The run writes `out/board.json` (ranked rows), `out/data.js` (the dashboard's data), `out/dashboard/` (the page) and `out/dossier.json` (the summary the judge reads).

---

<sub>Entered on [make.fun](https://make.fun/?ref=228sd6bf&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
