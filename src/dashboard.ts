export const dashboard = /* HTML */ `<!doctype html>
  <html lang="en">
    <meta charset="utf-8" /><meta
      name="viewport"
      content="width=device-width, initial-scale=1"
    />
    <title>Service status</title>
    <style>
      * {
        box-sizing: border-box;
      }
      body {
        font: 15px system-ui;
        color: #15332f;
        background: #f5f8f7;
        margin: 0;
      }
      main {
        max-width: 850px;
        margin: clamp(32px, 10vh, 110px) auto;
        padding: 0 20px;
      }
      header,
      footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        flex-wrap: wrap;
      }
      header {
        font-weight: 650;
      }
      svg {
        vertical-align: middle;
        margin-right: 9px;
      }
      a,
      footer,
      time,
      dt {
        color: #526c65;
        font-size: 13px;
      }
      a {
        text-underline-offset: 4px;
        font-weight: 500;
      }
      h1 {
        font-size: clamp(30px, 5vw, 46px);
        line-height: 1.12;
        letter-spacing: -0.045em;
        margin: 46px 0 28px;
      }
      section {
        background: white;
        border: 1px solid #dae5e0;
        border-radius: 16px;
        overflow: hidden;
      }
      article {
        padding: 22px;
        display: grid;
        align-items: center;
        grid-template-columns: 2fr 1fr 1.3fr 1fr;
        gap: 16px;
      }
      article + article {
        border-top: 1px solid #e2ebe6;
      }
      strong {
        overflow-wrap: anywhere;
        font-size: 17px;
        letter-spacing: -0.02em;
      }
      b {
        justify-self: end;
        font-size: 13px;
        padding: 5px 11px;
        border-radius: 20px;
        text-transform: capitalize;
        background: #eff2f4;
        color: #536371;
      }
      b:before {
        content: "";
        display: inline-block;
        background: currentColor;
        width: 7px;
        height: 7px;
        border-radius: 100%;
        margin-right: 7px;
        vertical-align: 2px;
      }
      .up {
        color: #09734a;
        background: #e1f7ee;
      }
      .down {
        color: #bb3a27;
        background: #ffede9;
      }
      .stale {
        color: #87500c;
        background: #fff3d8;
      }
      dl {
        margin: 0;
        font-variant-numeric: tabular-nums;
      }
      dd {
        margin: 3px 0 0;
      }
      footer {
        margin-top: 20px;
      }
      section:empty {
        display: none;
      }
      @media (max-width: 600px) {
        article {
          grid-template-columns: 1fr 1fr;
          padding: 17px;
        }
        b {
          grid-area: 1/2;
        }
        dl + dl {
          text-align: right;
        }
      }
    </style>
    <main>
      <header>
        <span
          ><svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
            <rect width="30" height="30" rx="9" fill="#11654f" />
            <path
              d="M4 16h6l3-9 5 16 3-7h5"
              fill="none"
              stroke="white"
              stroke-width="2"
              stroke-linejoin="round"
            /></svg
          >Service status</span
        ><a href="/admin">Admin</a>
      </header>
      <h1 aria-live="polite">Checking services…</h1>
      <section></section>
      <footer><span>Refreshes every 30 seconds</span><time></time></footer>
    </main>
    <script>
      const title = document.querySelector("h1"),
        list = document.querySelector("section"),
        stamp = document.querySelector("time");
      function el(tag, text) {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
      }
      function pair(label, value) {
        const dl = el("dl", "");
        dl.append(el("dt", label), el("dd", value));
        return dl;
      }
      function row(site) {
        const item = el("article", ""),
          badge = el("b", site.status);
        badge.className = site.status;
        item.append(
          el("strong", site.alias),
          pair(
            "Response",
            site.latency_ms == null ? "—" : site.latency_ms + " ms",
          ),
          pair(
            "Last check",
            site.checked_at
              ? new Date(site.checked_at).toLocaleTimeString()
              : "—",
          ),
          badge,
        );
        if (site.checked_at)
          item.title = new Date(site.checked_at).toLocaleString();
        return item;
      }
      async function refresh() {
        try {
          const response = await fetch("/api/status", {
            cache: "no-store",
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) throw Error();
          const sites = await response.json();
          const count = (s) => sites.filter((x) => x.status === s).length;
          const active = sites.length - count("paused");
          title.textContent = !active
            ? "No active services"
            : count("down")
              ? count("down") +
                (count("down") === 1 ? " service down" : " services down")
              : count("stale")
                ? "Checks overdue"
                : count("pending")
                  ? "Waiting for checks"
                  : "All active services up";
          list.replaceChildren(...sites.map(row));
          stamp.textContent = "Updated " + new Date().toLocaleTimeString();
        } catch {
          title.textContent = "Status unavailable";
          list.replaceChildren();
          stamp.textContent = "Retrying automatically";
        }
      }
      refresh();
      setInterval(refresh, 30000);
    </script>
  </html>`;
