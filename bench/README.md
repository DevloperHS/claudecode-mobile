# Model Casting Call

Type a task, get a role card (weighted skill vector), and see sample model candidates ranked by weighted dot product, entirely in the browser.

> **SAMPLE DATA.** All models, scores, prices and latencies in `data/models.js` are fictional and illustrative. They are not real measurements or real benchmark results.

## Run
```
cd bench
python3 -m http.server 8080   # then open http://localhost:8080
node --test                   # run tests
```
No dependencies or build step.

## Use
- Chips (Cost, Speed, Quality, Context size, Vision, Open weights, Privacy, Tool use): tap = weight up, shift-click / right-click / long-press = weight down.
- Budget cap slider hides models whose estimated cost per run (assumes 2000 input and 800 output tokens) exceeds the cap.
- Badges: Overqualified (a much cheaper model scores within 2%) and Underqualified (weak at a heavily weighted skill).

## Out of scope
Live audition, Prompt Costume panel, LLM calls. `scripts/refresh-data.js` is a stub for sourcing real data later.
