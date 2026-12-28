export const page = /* HTML */ `<!doctype html>
  <html lang="en">
    <meta charset="utf-8" /><meta
      name="viewport"
      content="width=device-width, initial-scale=1"
    />
    <title>Uptime Worker</title>
    <style>
      * {
        box-sizing: border-box;
      }
      body {
        background: #f6f8f7;
        color: #162d29;
        font: 16px system-ui;
        margin: 9vh auto;
        padding: 0 20px;
        max-width: 820px;
      }
      h1 {
        letter-spacing: -0.05em;
        margin: 0 0 26px;
      }
      h1:before {
        content: "";
        display: inline-block;
        width: 13px;
        height: 13px;
        border-radius: 50%;
        background: #17a478;
        margin-right: 12px;
      }
      form,
      article,
      header {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      header {
        justify-content: space-between;
      }
      article {
        border-bottom: 1px solid #d8e1dd;
        padding: 18px 0;
        flex-wrap: wrap;
      }
      input,
      button {
        font: inherit;
        border-radius: 7px;
        border: 1px solid #c3d1cc;
        background: white;
        padding: 10px;
        color: inherit;
      }
      input,
      article div {
        flex: 1;
        min-width: 0;
      }
      article div {
        min-width: 190px;
        overflow-wrap: anywhere;
      }
      button {
        cursor: pointer;
        font-size: 14px;
      }
      button:hover {
        border-color: #146551;
      }
      form button {
        background: #146551;
        color: white;
      }
      small {
        display: block;
        margin-top: 6px;
        color: #506863;
      }
      p {
        color: #a53624;
      }
      footer {
        margin-top: 20px;
        color: #506863;
        font-size: 14px;
      }
      [hidden] {
        display: none;
      }
      #add {
        flex-wrap: wrap;
      }
      #add input {
        min-width: 155px;
      }
    </style>
    <main>
      <header>
        <h1>Uptime Worker</h1>
        <button hidden id="lock">Lock</button>
      </header>
      <form id="login">
        <input
          required
          type="password"
          autocomplete="current-password"
          aria-label="API key"
          placeholder="API key"
        /><button>Unlock</button>
      </form>
      <section hidden id="panel">
        <form id="add">
          <input
            required
            type="url"
            aria-label="Site URL"
            placeholder="https://example.com"
          /><input
            maxlength="48"
            placeholder="Public alias (optional)"
            aria-label="Public alias"
          /><button>Add site</button>
        </form>
        <div id="list"></div>
        <footer>
          Checks run automatically. This list refreshes every 30 seconds.
        </footer>
      </section>
      <p role="alert"></p>
    </main>
    <script>
      const get = (s) => document.querySelector(s),
        login = get("#login"),
        panel = get("#panel"),
        add = get("#add"),
        list = get("#list"),
        lock = get("#lock"),
        message = get("p");
      let key = "",
        timer;
      async function api(path = "", method = "GET", body) {
        const res = await fetch("/api/monitors" + path, {
          method,
          headers: {
            Authorization: "Bearer " + key,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw Error(data.error);
        return data;
      }
      function element(tag, text) {
        const e = document.createElement(tag);
        e.textContent = text;
        return e;
      }
      function row(m) {
        const item = element("article", ""),
          info = element("div", "");
        info.append(element("strong", m.alias), element("small", m.url));
        const rename = element("button", "Rename");
        rename.onclick = () => {
          const alias = prompt("Public alias (leave blank to reset)", m.alias);
          if (alias !== null) run(() => api("/" + m.id, "PATCH", { alias }));
        };
        const state = m.paused
          ? "Paused"
          : m.up === null
            ? "Pending"
            : m.up
              ? "Up"
              : "Down";
        info.append(
          element(
            "small",
            state +
              (m.checked_at
                ? " · " +
                  (m.status || "No response") +
                  " · " +
                  m.latency_ms +
                  " ms · " +
                  new Date(m.checked_at).toLocaleString()
                : ""),
          ),
        );
        const pause = element("button", m.paused ? "Resume" : "Pause"),
          remove = element("button", "Remove");
        pause.onclick = () =>
          run(() => api("/" + m.id, "PATCH", { paused: !m.paused }));
        remove.onclick = () => {
          if (confirm("Remove " + m.url + "?"))
            run(() => api("/" + m.id, "DELETE"));
        };
        item.append(info, rename, pause, remove);
        return item;
      }
      async function run(action) {
        clearTimeout(timer);
        try {
          if (action) await action();
          const sites = await api();
          message.textContent = "";
          login.hidden = true;
          panel.hidden = lock.hidden = false;
          list.replaceChildren(...sites.map(row));
          if (!sites.length) list.textContent = "No sites yet.";
        } catch (e) {
          message.textContent = e.message;
        }
        clearTimeout(timer);
        if (!panel.hidden) timer = setTimeout(() => run(), 30000);
      }
      login.onsubmit = (e) => {
        e.preventDefault();
        key = login.elements[0].value;
        login.reset();
        run();
      };
      add.onsubmit = (e) => {
        e.preventDefault();
        run(async () => {
          await api("", "POST", {
            url: add.elements[0].value,
            alias: add.elements[1].value,
          });
          add.reset();
        });
      };
      lock.onclick = () => location.reload();
    </script>
  </html>`;
