// What the console cannot do from WebAssembly alone: read a reply while it arrives, keep a list
// scrolled to its end, and save a file. The console talks to these through named hooks.
(() => {
  const hooks = (window.__bw_hooks ||= {});
  let stop = null;

  // Port message: JSON {url, headers, body}, or "" to stop.
  // Answers: open "<unix ms>", data "<ms since open>\n<text>", end "<ms since open>\n<status>".
  hooks.stream = {
    destroyed() { stop?.abort(); },
    async onPort(_el, message, ctx) {
      stop?.abort();
      stop = null;
      if (!message) return;
      const me = (stop = new AbortController());
      const began = Date.now();
      const say = (name, text) => { if (stop === me) ctx.push(name, text); };
      let held = "", timer = 0, status = 0;
      const flush = () => {
        clearTimeout(timer);
        timer = 0;
        if (held) say("data", `${Date.now() - began}\n${held}`);
        held = "";
      };
      say("open", `${began}`);
      try {
        const { url, headers, body } = JSON.parse(message);
        const reply = await fetch(url, { method: "POST", headers, body, signal: me.signal });
        status = reply.status;
        const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          held += value;
          timer ||= setTimeout(flush, 50);
        }
      } catch {
        if (status === 200) status = -1;
      }
      flush();
      say("end", `${Date.now() - began}\n${status}`);
    },
  };

  const ends = new WeakMap();
  hooks.follow = {
    mounted(el) {
      let stuck = true;
      const down = () => { el.scrollTop = el.scrollHeight; };
      const watch = new MutationObserver(() => { if (stuck) down(); });
      watch.observe(el, { childList: true, subtree: true, characterData: true });
      el.addEventListener("scroll", () => { stuck = el.scrollHeight - el.scrollTop - el.clientHeight < 48; });
      ends.set(el, { watch, pin() { stuck = true; down(); } });
      down();
    },
    onPort(el) { ends.get(el)?.pin(); },
    destroyed(el) { ends.get(el)?.watch.disconnect(); },
  };

  // Port message: file name, a line break, then the text.
  hooks.save = {
    onPort(_el, message) {
      const cut = message.indexOf("\n");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([message.slice(cut + 1)], { type: "text/plain" }));
      link.download = message.slice(0, cut);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
  };

  // Port message: the server's answer {url, data}. Posts the signed order to the payment gateway, in a new
  // tab where the browser allows that after a request (Safari does not).
  // Shows someone's own HTML (`data-page`) in a frame that may not run scripts.
  const show = (el) => { if (el.sandbox?.length && !el.sandbox.contains("allow-scripts") && el.srcdoc !== el.dataset.page) el.srcdoc = el.dataset.page || ""; };
  hooks.page = { mounted: show, updated: show };

  hooks.pay = {
    onPort(_el, message) {
      const { url, data } = JSON.parse(message);
      if (!/^https?:\/\//.test(url)) return;
      const form = document.createElement("form");
      form.action = url;
      form.method = "POST";
      const agent = navigator.userAgent;
      if (!agent.includes("Safari") || agent.includes("Chrome")) form.target = "_blank";
      for (const [name, value] of Object.entries(data)) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.append(input);
      }
      document.body.append(form);
      form.submit();
      form.remove();
    },
  };
})();
