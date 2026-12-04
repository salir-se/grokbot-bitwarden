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
      <div className="copy-heading">
        <span>Ready to copy</span>
        <span aria-hidden="true">↗</span>
      </div>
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
        {copied ? "Copied" : label} <span aria-hidden="true">{copied ? "✓" : "→"}</span>
      </button>
    </div>
  );
}

export function InstallPage() {
  return (
    <>
      <a className="skip-link" href="#grok-bot">
        Skip to setup
      </a>
      <nav className="masthead" aria-label="Page navigation">
        <a className="wordmark" href={SITE_ORIGIN}>
          <span className="brand-mark" aria-hidden="true">
            gb.
          </span>{" "}
          Grokbot Bitwarden
        </a>
        <a href="#facts">
          A few things to know <span aria-hidden="true">↗</span>
        </a>
      </nav>
      <header className="hero">
        <div>
          <p className="eyebrow">A companion. A connection. Your control.</p>
          <h1>Install Grokbot Bitwarden</h1>
          <p className="hero-copy">
            Connect the companion to Grok Bot. Then unlock Bitwarden on your own access page and
            approve the connection with a six-digit code.
          </p>
          <a className="button-link" href="#grok-bot">
            Set up the connector <span aria-hidden="true">↓</span>
          </a>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <svg
            viewBox="0 0 440 300"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            focusable="false"
          >
            <circle cx="300" cy="150" r="126" opacity=".15" />
            <circle cx="300" cy="150" r="107" opacity=".1" />
            <rect x="25" y="85" width="250" height="165" rx="14" />
            <path d="M25 118h250M120 250v20m-35 0h110" />
            <circle cx="45" cy="102" r="2" />
            <circle cx="58" cy="102" r="2" />
            <circle cx="71" cy="102" r="2" />
            <rect x="52" y="140" width="195" height="30" rx="5" />
            <rect x="52" y="187" width="195" height="30" rx="5" />
            <path d="M69 155h72M69 202h3m12 0h3m12 0h3m12 0h3" />
            <rect x="315" y="35" width="87" height="170" rx="15" />
            <path d="M344 51h29M347 189h23" />
            <rect x="340" y="104" width="37" height="34" rx="5" />
            <path d="M348 104V93a11 11 0 0 1 22 0v11M359 118v8" />
            <path d="M275 176c31 0 10-53 40-53" strokeDasharray="4 9" />
          </svg>
          <p>Two sides. One connection.</p>
        </div>
      </header>
      <aside className="journey" aria-label="Setup overview">
        <p className="eyebrow">The path from here</p>
        <ol>
          <li>
            <span>01</span>
            <div>
              <strong>Connect Grok Bot</strong>
              <p>Add the hosted companion with the steps below.</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>Open your access page</strong>
              <p>Unlock Bitwarden on your own device, outside Grok Bot.</p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>Approve the connection</strong>
              <p>Read the six-digit code to Grok Bot. Keep your page open.</p>
            </div>
          </li>
        </ol>
        <p className="journey-note">
          Connection and approval are separate from filling a website login.
        </p>
      </aside>
      <main>
        <section id="grok-bot" className="setup-section" tabIndex={-1}>
          <div className="section-intro">
            <p className="eyebrow">01 / The hosted companion</p>
            <h2>Install in Grok Bot</h2>
            <p>
              Grok Bot desktop uses a custom remote connector. The server URL is{" "}
              <code>{MCP_URL}</code>. Its health field <code>secretHandling</code> is{" "}
              <code>none</code>. Adding the connector does not install native autofill and does not
              approve a credential release. The copied steps then continue on your access page,
              where you unlock Bitwarden and approve Grok Bot.
            </p>
            <p className="small-note">Keep passwords and pairing secrets out of chat.</p>
          </div>
          <CopyBlock label="Copy Grok Bot connector" text={GROK_CONNECTOR} />
        </section>
        <section id="cli" className="setup-section">
          <div className="section-intro">
            <p className="eyebrow">02 / On your machine</p>
            <h2>Run the CLI on your machine</h2>
            <p>
              Run <code>{CLI_COMMANDS}</code>. Bun installs that package and runs it on your
              machine. The command prints <code>{CLI_STDOUT}</code>. It does not unlock Bitwarden.
              The persistent local CLI, which would stay available after this webpage closes, is not
              this command and is not available in this build.
            </p>
          </div>
          <div>
            <CopyBlock label="Copy CLI commands" text={CLI_COMMANDS} />
            <p className="expected-output">
              Expected stdout: <code>{CLI_STDOUT}</code>
            </p>
          </div>
        </section>
        <section id="facts">
          <p className="eyebrow">Before you begin</p>
          <h2>A few things to know</h2>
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
        <p className="origin">{SITE_ORIGIN}</p>
        <a className="coffee-button" href={COFFEE_URL} rel="noreferrer noopener">
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 24 28"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 8h14l-2 17H7L5 8Z" fill="#fff" />
            <path d="m4 4-1 4h18l-1-4H4Zm3-3h10l2 3H5l2-3Z" fill="#fff" />
            <path d="m6 12 1 9h10l1-9H6Z" fill="#ffdd00" />
          </svg>
          <span>{COFFEE_LABEL}</span>
        </a>
      </footer>
    </>
  );
}
