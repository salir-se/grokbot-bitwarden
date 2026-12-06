import { useState } from "react";

import { PAGE_BRAND } from "../../../packages/mcp-plugin/src/page-brand.ts";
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
  receiverDownloadPaths,
  SITE_ORIGIN,
  STAGING_FAQ,
  STAGING_GROK_CONNECTOR,
  stagingGrokConnector,
} from "./content.ts";

declare const GBB_SITE_STAGING: boolean | undefined;
declare const GBB_BUILD_SHA: string | undefined;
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

function GrokMark() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox={PAGE_BRAND.viewBox}>
      <image href="/brand.png" width={PAGE_BRAND.width} height={PAGE_BRAND.height} />
    </svg>
  );
}

function VaultMark() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="10" y="8" width="44" height="46" rx="7" />
      <rect x="16" y="14" width="32" height="34" rx="4" />
      <circle cx="31" cy="31" r="8" />
      <circle cx="31" cy="31" r="3" />
      <path d="M31 19v4m0 16v4m-12-12h4m16 0h4m-20.5-8.5 3 3m11 11 3 3m0-17-3 3m-11 11-3 3M17 54v4h7v-4m17 0v4h7v-4M54 19h3v10h-3" />
    </svg>
  );
}

export function InstallPage({
  buildLabel = BUILD_LABEL,
  staging = STAGING,
  sourceSha = typeof GBB_BUILD_SHA === "string" ? GBB_BUILD_SHA : "",
}: { buildLabel?: string; staging?: boolean; sourceSha?: string } = {}) {
  const prompt = staging
    ? sourceSha
      ? stagingGrokConnector(sourceSha)
      : STAGING_GROK_CONNECTOR
    : GROK_CONNECTOR;
  const receiverPaths = sourceSha
    ? receiverDownloadPaths(sourceSha)
    : { zipPath: RECEIVER_ZIP_PATH, receiptPath: RECEIVER_RECEIPT_PATH };
  const questions = staging ? STAGING_FAQ : FAQ;
  return (
    <>
      <a className="skip-link" href="#grok-bot">
        Skip to setup
      </a>
      <div className="connection-welcome">
        <nav className="masthead" aria-label="Page navigation">
          <a className="wordmark" href={SITE_ORIGIN} aria-label="Grok Bot and Bitwarden">
            <span className="brand-signature" aria-hidden="true">
              <span className="brand-mark">
                <GrokMark />
              </span>
              <span className="brand-link" />
              <span className="brand-vault">
                <VaultMark />
              </span>
            </span>
            <span>
              Grok Bot <span className="brand-divider">/</span> Bitwarden
            </span>
          </a>
          <a href="#facts">
            A few things to know <span aria-hidden="true">↗</span>
          </a>
        </nav>
        <header className="hero">
          <p className="eyebrow">Your agent. Your vault. Your say.</p>
          <h1>
            Give your agent access.
            <br />
            Keep the decisions.
          </h1>
          <p className="hero-copy">
            {staging
              ? "Let Grok Bot fill logins, passwords and TOTP codes. You control approvals and allowances from your own device."
              : "Paste one setup prompt into Grok Bot. Unlock Bitwarden on your own device and control approval decisions."}
          </p>
          <figure className="connection-route" aria-label="Your access page connects to Grok Bot">
            <div className="route-end">
              <span className="route-node route-vault">
                <VaultMark />
              </span>
              <strong>Your access page</strong>
              <span>Unlock + approval</span>
            </div>
            <div className="route-link">
              <span>{staging ? "Encrypted, approved fields" : "Connection + decisions"}</span>
              <i aria-hidden="true" />
            </div>
            <div className="route-end">
              <span className="route-node route-grok">
                <GrokMark />
              </span>
              <strong>{staging ? "Grok Bot’s browser" : "Grok Bot"}</strong>
              <span>{staging ? "Extension + filling" : "Requests + decisions"}</span>
            </div>
          </figure>
          <a className="button-link" href="#grok-bot">
            Get the setup prompt <span aria-hidden="true">↓</span>
          </a>
        </header>
      </div>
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
                <a href={receiverPaths.zipPath} download>
                  Download the unpacked extension ZIP
                </a>
                {" · "}
                <a href={receiverPaths.receiptPath}>Source and SHA-256 receipt</a>. Extract it, then
                use Chrome&apos;s Load unpacked control; downloading alone does not install it.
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
