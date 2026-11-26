// Simulates Google's in-place "Ask anything" → AI Mode transition, as observed live on
// google.com/search?q=pitch+vc (Nov 2026). Like Google's jsaction handler it runs in the bubble
// phase on document, walks the AI root's *current* ancestors (wherever it is at submit time),
// and relies on Google's real hiding rule (see the fixture <style>).
(() => {
  const submit = (textarea) => {
    const question = textarea.value.trim();
    if (!question) return;
    const root = document.getElementById("eKIzJc");
    if (!root) return;
    const url = new URL(location.href);
    url.searchParams.set("csuir", "1");
    url.searchParams.set("udm", "50");
    url.searchParams.set("aioh", "3");
    url.hash = "aof=1";
    history.pushState({}, "", url);
    document.body.classList.add("I4P0zd");
    window.__aiModeChainAtSubmit = [];
    for (let el = root.parentElement; el && el !== document.body; el = el.parentElement) {
      el.classList.add("Dylz0d");
      window.__aiModeChainAtSubmit.push(el.id || el.className);
    }
    root.classList.add("Dylz0d", "OEFRze");
    root.setAttribute("data-lf-root", "");
    // The answer streams in after a network round trip.
    setTimeout(() => {
      root.innerHTML = `
        <div class="WzWwpc" role="main">
          <div data-xid="aim-mars-turn-root" id="aim-turn">
            <div id="aim-question">${question.replace(/[<>&]/g, "")}</div>
            <div id="aim-answer">A seed pitch deck covers the problem, solution, market, traction, team and the ask.</div>
          </div>
          <div class="y4VEUd"><textarea class="ITIRGe" aria-label="Ask anything" id="aim-input"></textarea></div>
        </div>`;
    }, 50);
  };
  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (event.key === "Enter" && !event.shiftKey && target instanceof HTMLTextAreaElement && target.matches("textarea.ITIRGe")) {
      event.preventDefault();
      submit(target);
    }
  });
  document.addEventListener("click", (event) => {
    const send = event.target instanceof Element ? event.target.closest("#aio-send") : null;
    const textarea = send?.closest(".lACQkd")?.querySelector("textarea.ITIRGe");
    if (textarea) submit(textarea);
  });
})();
