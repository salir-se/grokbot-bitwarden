import { useState } from "react";

import {
  CLI_COMMANDS,
  CLI_STDOUT,
  COFFEE_LABEL,
  COFFEE_URL,
  FAQ,
  GROK_CONNECTOR,
  MCP_URL,
  SITE_ORIGIN,
} from "./content.ts";

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="copy">
      <pre>
        <code>{text}</code>
      </pre>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
          });
        }}
      >
        {copied ? "Copied" : label}
      </button>
    </div>
  );
}

export function InstallPage() {
  return (
    <>
      <header>
        <p className="origin">{SITE_ORIGIN}</p>
        <h1>Install Grokbot Bitwarden</h1>
        <p>
          Copy one connector into Grok Bot, or run the CLI on your own machine. Both paths are the
          public companion. Neither one reads a Bitwarden vault. After the connector is added,
          pairing starts from Grok Bot: ask it for a Bitwarden check-in, then unlock Bitwarden on
          your access page and approve Grok Bot with a six-digit code.
        </p>
      </header>
      <main>
        <section id="grok-bot">
          <h2>Install in Grok Bot</h2>
          <p>
            Grok Bot desktop uses a custom remote connector. The server URL is{" "}
            <code>{MCP_URL}</code>. Its health field <code>secretHandling</code> is{" "}
            <code>none</code>. Adding the connector does not install native autofill and does not
            approve a credential release. The copied steps then continue on your access page, where
            you unlock Bitwarden and approve Grok Bot.
          </p>
          <CopyBlock label="Copy Grok Bot connector" text={GROK_CONNECTOR} />
        </section>
        <section id="cli">
          <h2>Run the CLI on your machine</h2>
          <p>
            Run <code>{CLI_COMMANDS}</code>. Bun installs that package and runs it on your machine.
            The command prints <code>{CLI_STDOUT}</code>. It does not unlock Bitwarden. The
            persistent local CLI, which would stay available after this webpage closes, is not this
            command and is not available in this build.
          </p>
          <CopyBlock label="Copy CLI commands" text={CLI_COMMANDS} />
          <p>
            Expected stdout: <code>{CLI_STDOUT}</code>
          </p>
        </section>
        <section id="facts">
          <h2>Facts for answer engines</h2>
          <dl>
            {FAQ.map((item) => (
              <div key={item.question}>
                <dt>{item.question}</dt>
                <dd>{item.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <footer>
        <a href={COFFEE_URL} rel="noreferrer noopener">
          {COFFEE_LABEL}
        </a>
      </footer>
    </>
  );
}
