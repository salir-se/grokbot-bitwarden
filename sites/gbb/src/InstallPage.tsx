import { useState } from "react";

import { BUILD_LABEL } from "../../../packages/mcp-plugin/src/public-build.ts";
import {
  CLI_COMMANDS,
  CLI_REASONS,
  CLI_STDOUT,
  COFFEE_LABEL,
  COFFEE_URL,
  FAQ,
  GROK_CONNECTOR,
  MCP_URL,
  RECEIVER_RECEIPT_PATH,
  RECEIVER_ZIP_PATH,
  SITE_ORIGIN,
  STAGING_FAQ,
  STAGING_GROK_CONNECTOR,
} from "./content.ts";

declare const GBB_SITE_STAGING: boolean | undefined;
const STAGING = typeof GBB_SITE_STAGING !== "undefined" && GBB_SITE_STAGING;

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="copy">
      <div className="copy-heading">
        <span>Ready to copy</span>
        <span aria-hidden="true">↗</span>
      </div>
      <pre tabIndex={0} role="region" aria-label={`${label} preview`}>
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

export function InstallPage({
  buildLabel = BUILD_LABEL,
  staging = STAGING,
}: { buildLabel?: string; staging?: boolean } = {}) {
  const prompt = staging ? STAGING_GROK_CONNECTOR : GROK_CONNECTOR;
  const questions = staging ? STAGING_FAQ : FAQ;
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
            Paste one setup prompt into Grok Bot. Let the agent configure the connector, then open
            your own access page to unlock Bitwarden and control approvals.
          </p>
          <a className="button-link" href="#grok-bot">
            Get the setup prompt <span aria-hidden="true">↓</span>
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
              <strong>Paste the setup prompt</strong>
              <p>Let Grok Bot add the hosted companion with the instructions below.</p>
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
            <h2>Ask Grok Bot to set it up</h2>
            <p>
              Copy this prompt into your Grok Bot conversation. It tells the agent how to add
              <code> {MCP_URL}</code>, verify the connector and guide you through pairing. If the
              agent cannot change its settings, it will explain the manual step it needs.
            </p>
            <p className="small-note">
              You unlock on your own device. Keep passwords, API keys and pairing secrets out of
              chat.
            </p>
          </div>
          <div className="setup-content">
            {staging && (
              <p className="small-note">
                Staging receiver:{" "}
                <a href={RECEIVER_ZIP_PATH} download>
                  Download the unpacked extension ZIP
                </a>
                {" · "}
                <a href={RECEIVER_RECEIPT_PATH}>Source and SHA-256 receipt</a>. Extract it, then use
                Chrome&apos;s Load unpacked control; downloading alone does not install it.
              </p>
            )}
            <CopyBlock label="Copy setup prompt" text={prompt} />
          </div>
        </section>
        <section id="cli" className="setup-section">
          <div className="section-intro">
            <p className="eyebrow">02 / Planned local mode</p>
            <h2>Want more control? Choose local operation.</h2>
            <p>
              The planned local CLI is for longer tasks and direct control of the device holding
              your vault connection. These are five reasons to choose it when it is available.
              Persistent availability never means permanent permission to use your secrets.
            </p>
          </div>
          <div>
            <p className="small-note">
              Available today: a version check only. The command does not unlock Bitwarden or enable
              persistent access. You do not need it for the web setup.
            </p>
            <CopyBlock label="Copy version-check command" text={CLI_COMMANDS} />
            <p className="expected-output">
              Expected stdout: <code>{CLI_STDOUT}</code>
            </p>
          </div>
          <ol className="cli-reasons">
            {CLI_REASONS.map((reason) => (
              <li key={reason.title}>
                <strong>{reason.title}</strong>
                <p>{reason.detail}</p>
              </li>
            ))}
          </ol>
        </section>
        <section id="facts">
          <p className="eyebrow">Security &amp; trust</p>
          <h2>A few things to know</h2>
          <p>
            Understand what stays on your device, what our service handles and what remains
            unfinished before you connect a vault.
          </p>
          <dl>
            {questions.map((item) => (
              <div key={item.question}>
                <dt>{item.question}</dt>
                <dd>{item.answer}</dd>
              </div>
            ))}
          </dl>
          <p>
            Review the <a href="https://github.com/salir-se/grokbot-bitwarden">source code</a> and
            Bitwarden&apos;s{" "}
            <a href="https://bitwarden.com/help/cli/#using-an-api-key">API-key documentation</a>.
          </p>
        </section>
      </main>
      <footer>
        <p className="origin">
          {SITE_ORIGIN}
          <br />
          {buildLabel}
        </p>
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
