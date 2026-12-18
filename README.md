<div align="center">

<img src=".github/readme/hero.svg" alt="Veil. Left, a customer's trace file read in the browser, with secret and sealed values shown as bars. Right, a vendor's typed question. A dashed boundary between them; the only thing crossing it is the answer 'between 5 and 19', costing 0 bits." width="900">

# Veil

### The file stays home. The answer travels.

Veil is an Atlassian Forge app for Jira and Jira Service Management. It lets a vendor, or an AI agent, get answers from a customer's logs without ever receiving the logs. The file is read only in the customer's browser. A type checker decides, from the wording of each question alone, whether its answer may leave and what it costs against a budget in bits. A supplier can also show a customer that a workable plan reaches a milestone within a stated number of working days, with a zero-knowledge proof, without showing the plan. **[Install Veil on your Atlassian site](https://developer.atlassian.com/console/install/cbd58da0-36f7-4464-80e6-728b8b903873?signature=AYABeJJRVelejkubSEE0Xo6Sro4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBO%2BvPDQTUBEuTE5DGQZ3juwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDB8eeW5mied4lt81nwIBEIA7hgMUuPyeJxTyG6Vm5UiRdMxNGuTyD3o8hN7mq4WCKiloWhbvsL3RPFJUxTY8weBI3FLZe5FdUWltIQ8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHdfU3pUc0Bfsh3V8FiEl04AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTJ5YG3rAqTTxOs5QAgEQgDv7IPpUZZ3eeKOWjjOP3uIZj%2FwkSe%2Bs4sdHxI9%2Bxf8FODWB%2BgUsksUEQnOBTBfpShrJVZCjFNMS2WrtpQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAc1yNr60Mi2byGtRSduDpgoAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy6SRD2J79Knij855MCARCAO1jNxt%2BzXOtQEM%2F1V5sMC2MX%2F1KE1ucfmocy4BMxN9gOsoZVETJn94HIRCF%2BMQOMzq%2FieJot%2BV4kvaD4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAELsHwRY7aXGaTwDs%2B0Nz4P%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjrEjDJK3hrdKmzmv%2FRM3W315mz5NFNygR2JS%2FgdOOSEBYfwrGT50PGzHO3%2BJbZGtOVRRIx0vM1r5Eb9daV3Py6wA%3D&product=jira&product=confluence)** and run the guided demo; it needs no second site.

<a href="https://developer.atlassian.com/console/install/cbd58da0-36f7-4464-80e6-728b8b903873?signature=AYABeJJRVelejkubSEE0Xo6Sro4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBO%2BvPDQTUBEuTE5DGQZ3juwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDB8eeW5mied4lt81nwIBEIA7hgMUuPyeJxTyG6Vm5UiRdMxNGuTyD3o8hN7mq4WCKiloWhbvsL3RPFJUxTY8weBI3FLZe5FdUWltIQ8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHdfU3pUc0Bfsh3V8FiEl04AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTJ5YG3rAqTTxOs5QAgEQgDv7IPpUZZ3eeKOWjjOP3uIZj%2FwkSe%2Bs4sdHxI9%2Bxf8FODWB%2BgUsksUEQnOBTBfpShrJVZCjFNMS2WrtpQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAc1yNr60Mi2byGtRSduDpgoAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy6SRD2J79Knij855MCARCAO1jNxt%2BzXOtQEM%2F1V5sMC2MX%2F1KE1ucfmocy4BMxN9gOsoZVETJn94HIRCF%2BMQOMzq%2FieJot%2BV4kvaD4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAELsHwRY7aXGaTwDs%2B0Nz4P%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjrEjDJK3hrdKmzmv%2FRM3W315mz5NFNygR2JS%2FgdOOSEBYfwrGT50PGzHO3%2BJbZGtOVRRIx0vM1r5Eb9daV3Py6wA%3D&product=jira&product=confluence"><img src="https://img.shields.io/badge/Install%20Veil-on%20your%20Atlassian%20site-0052CC?style=for-the-badge&logo=atlassian&logoColor=white" alt="Install Veil on your Atlassian site"></a>

[Watch the film](VIDEO_URL) · [Devpost](DEVPOST_URL) · [Try it live](#try-it-live) · [Open verifier](verifier/)

Live on two real Atlassian sites: [veil-dev.atlassian.net](https://veil-dev.atlassian.net) (the customer, "Harbor Bank") and [veil-partner.atlassian.net](https://veil-partner.atlassian.net) (the vendor, "Northwind"). Both are private and need an invitation; see [the two live sites](#the-two-live-sites).

[![Atlassian Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC?style=flat-square&logo=atlassian&logoColor=white)](#live-deployment)
[![Jira Service Management](https://img.shields.io/badge/Jira-Service%20Management-0052CC?style=flat-square&logo=jira&logoColor=white)](#3-daniel-opens-the-file-and-it-stays-in-his-browser)
[![Confluence](https://img.shields.io/badge/Confluence-read%20in%20the%20browser-172B4D?style=flat-square&logo=confluence&logoColor=white)](#7-an-agent-that-never-reads-the-file)
[![Rovo agent](https://img.shields.io/badge/Rovo-agent%20%2B%20MCP-6554C0?style=flat-square&logo=atlassian&logoColor=white)](#7-an-agent-that-never-reads-the-file)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](#tech-stack)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](#tech-stack)
[![Circom 2](https://img.shields.io/badge/Circom-2.2.3-30363D?style=flat-square)](#8-harbor-asks-for-a-date)
[![Groth16 with snarkjs](https://img.shields.io/badge/Groth16-snarkjs%200.8-30363D?style=flat-square)](#8-harbor-asks-for-a-date)
[![Poseidon](https://img.shields.io/badge/hash-Poseidon-30363D?style=flat-square)](#9-the-history-behind-the-date-and-the-slip)
[![Ed25519](https://img.shields.io/badge/signatures-Ed25519-30363D?style=flat-square)](#2-harbor-and-northwind-pair-once)
[![RFC 3161 anchoring](https://img.shields.io/badge/anchoring-RFC%203161-30363D?style=flat-square)](#9-the-history-behind-the-date-and-the-slip)
[![Vitest and fast-check](https://img.shields.io/badge/Vitest-%2B%20fast--check-6E9F18?style=flat-square&logo=vitest&logoColor=white)](#13-how-it-is-tested)
[![Tests](https://img.shields.io/badge/tests-3707%20Vitest%20%2B%2084%20circuit%20passing-2EA043?style=flat-square)](#run-it-locally)
[![Codegeist 2026 entry](https://img.shields.io/badge/Codegeist%202026-entry-0052CC?style=flat-square&logo=atlassian&logoColor=white)](#try-it-live)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-2EA043?style=flat-square)](#licence-and-third-party-notices)

</div>

> **Read this first.** Veil is a development build, entered in Codegeist 2026. Its proof system uses a development setup and is **not production-secure**. Veil has **not** been independently security-reviewed. In the guided demo one Jira site plays both companies. Every feature below carries a status that says how far it has been seen working, with a date. The full list of what Veil does and does not ensure is under [Security model and limits](#security-model-and-limits).

---

## Contents

- [Watch the film](#watch-the-film)
- [Try it live](#try-it-live)
  - [Install Veil on your Atlassian site](#install-veil-on-your-atlassian-site)
  - [The two live sites](#the-two-live-sites)
  - [Quick start](#quick-start)
  - [Between two real sites](#between-two-real-sites)
- [The story, in chapters](#the-story-in-chapters)
  - [Prologue: can you attach your logs?](#prologue-can-you-attach-your-logs)
  - [1. Both companies install Veil](#1-both-companies-install-veil)
  - [2. Harbor and Northwind pair, once](#2-harbor-and-northwind-pair-once)
  - [3. Daniel opens the file, and it stays in his browser](#3-daniel-opens-the-file-and-it-stays-in-his-browser)
  - [4. Northwind's agent asks small, typed questions](#4-northwinds-agent-asks-small-typed-questions)
  - [5. The gate decides from the words alone](#5-the-gate-decides-from-the-words-alone)
  - [6. Every Secret answer has a price](#6-every-secret-answer-has-a-price)
  - [7. An agent that never reads the file](#7-an-agent-that-never-reads-the-file)
  - [8. Harbor asks for a date](#8-harbor-asks-for-a-date)
  - [9. The history behind the date, and the slip](#9-the-history-behind-the-date-and-the-slip)
  - [10. Daniel signs it off from one page](#10-daniel-signs-it-off-from-one-page)
  - [11. What this proves, and what it does not](#11-what-this-proves-and-what-it-does-not)
  - [12. How it is built](#12-how-it-is-built)
  - [13. How it is tested](#13-how-it-is-tested)
- [What has been seen on a live site](#what-has-been-seen-on-a-live-site)
- [Security model and limits](#security-model-and-limits)
- [Live deployment](#live-deployment)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Run it locally](#run-it-locally)
- [Glossary](#glossary)
- [Privacy](#privacy)
- [Support](#support)
- [Licence and third-party notices](#licence-and-third-party-notices)

## Watch the film

<table>
  <tr>
    <td><a href="VIDEO_URL"><img src=".github/readme/watch-film.svg" alt="Play the Veil film on YouTube. Harbor Bank, the customer on veil-dev.atlassian.net, and Northwind, the vendor on veil-partner.atlassian.net, either side of a dashed boundary line, with a play button on the line. Below: Answers cross. Data doesn't." width="100%"></a></td>
  </tr>
  <tr>
    <td valign="top"><b>The film</b> (just under 5 minutes) follows the same story as the chapters below, on the two live sites. Harbor Bank's customers keep getting logged out, and its vendor, Northwind, wants the trace file. Daniel, Harbor's security lead, opens it inside the support request instead: it is read in his browser and not uploaded. At Northwind, Priya and a diagnostic agent, running with no language model, send small typed questions and get back ranges and yes-or-no answers until the agent names a likely cause. Then Harbor asks for a date, and Northwind proves one without showing its plan. The plan slips, and the date moves. Daniel signs the ticket off in the Inspector and forwards the signed transcript to his auditor, unedited. Harbor Bank and Northwind are fictional; the sites and the app are real, and on-screen notes mark where waits or typing were shortened.</td>
  </tr>
  <tr>
    <td align="center"><a href="VIDEO_URL"><img src="https://img.shields.io/badge/%E2%96%B6%20Watch%20the%20film-on%20YouTube-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="Watch the Veil film on YouTube"></a><br><b>YouTube:</b> <a href="VIDEO_URL">VIDEO_URL</a></td>
  </tr>
</table>

## Try it live

### Install Veil on your Atlassian site

**[Install Veil on your Atlassian site](https://developer.atlassian.com/console/install/cbd58da0-36f7-4464-80e6-728b8b903873?signature=AYABeJJRVelejkubSEE0Xo6Sro4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBO%2BvPDQTUBEuTE5DGQZ3juwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDB8eeW5mied4lt81nwIBEIA7hgMUuPyeJxTyG6Vm5UiRdMxNGuTyD3o8hN7mq4WCKiloWhbvsL3RPFJUxTY8weBI3FLZe5FdUWltIQ8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHdfU3pUc0Bfsh3V8FiEl04AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTJ5YG3rAqTTxOs5QAgEQgDv7IPpUZZ3eeKOWjjOP3uIZj%2FwkSe%2Bs4sdHxI9%2Bxf8FODWB%2BgUsksUEQnOBTBfpShrJVZCjFNMS2WrtpQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAc1yNr60Mi2byGtRSduDpgoAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy6SRD2J79Knij855MCARCAO1jNxt%2BzXOtQEM%2F1V5sMC2MX%2F1KE1ucfmocy4BMxN9gOsoZVETJn94HIRCF%2BMQOMzq%2FieJot%2BV4kvaD4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAELsHwRY7aXGaTwDs%2B0Nz4P%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjrEjDJK3hrdKmzmv%2FRM3W315mz5NFNygR2JS%2FgdOOSEBYfwrGT50PGzHO3%2BJbZGtOVRRIx0vM1r5Eb9daV3Py6wA%3D&product=jira&product=confluence)**

This is the production share link. It installs Veil into Jira and Confluence on any Atlassian Cloud site where you are a site administrator. It was used on 2026-12-19 to install Veil from scratch on `veil-partner`, after the development install there was removed, and it worked.

### The two live sites

Veil runs on two real Atlassian Cloud sites. They are where the film was recorded and where every "Seen live" status in this README was seen.

| Site | In the story | What it does |
| --- | --- | --- |
| [veil-dev.atlassian.net](https://veil-dev.atlassian.net) | Harbor Bank, the customer | Owns the data. Its Jira Service Management portal is where the trace file is opened. Runs the development install. |
| [veil-partner.atlassian.net](https://veil-partner.atlassian.net) | Northwind, the vendor | Asks the questions and, later, proves the date. Runs the production install from the share link above (since 2026-12-19). |

Both sites are private. Opening them needs an invitation from the project owner, so a judge or reader cannot browse them. To see Veil work, install it on your own site with the link above and run the guided demo. The demo plays both companies on one site, over a loopback link, so you need no second site.

### Quick start

You need an Atlassian Cloud site with Jira where you are a site administrator. You do not need a second site, a trace file or an API key.

1. **Install.** Open [the install link](https://developer.atlassian.com/console/install/cbd58da0-36f7-4464-80e6-728b8b903873?signature=AYABeJJRVelejkubSEE0Xo6Sro4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBO%2BvPDQTUBEuTE5DGQZ3juwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDB8eeW5mied4lt81nwIBEIA7hgMUuPyeJxTyG6Vm5UiRdMxNGuTyD3o8hN7mq4WCKiloWhbvsL3RPFJUxTY8weBI3FLZe5FdUWltIQ8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHdfU3pUc0Bfsh3V8FiEl04AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTJ5YG3rAqTTxOs5QAgEQgDv7IPpUZZ3eeKOWjjOP3uIZj%2FwkSe%2Bs4sdHxI9%2Bxf8FODWB%2BgUsksUEQnOBTBfpShrJVZCjFNMS2WrtpQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAc1yNr60Mi2byGtRSduDpgoAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy6SRD2J79Knij855MCARCAO1jNxt%2BzXOtQEM%2F1V5sMC2MX%2F1KE1ucfmocy4BMxN9gOsoZVETJn94HIRCF%2BMQOMzq%2FieJot%2BV4kvaD4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAELsHwRY7aXGaTwDs%2B0Nz4P%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjrEjDJK3hrdKmzmv%2FRM3W315mz5NFNygR2JS%2FgdOOSEBYfwrGT50PGzHO3%2BJbZGtOVRRIx0vM1r5Eb9daV3Py6wA%3D&product=jira&product=confluence). Press **Get app**, choose your site, then press **Install**. Jira and Confluence are both ticked; there is no separate approval step. The dialog lists only sites you administer. The permission list includes "Share data with unlimited locations outside of Atlassian"; [What the install screen shows](#what-the-install-screen-shows) explains why. If the Jira install fails, press **Install** again: on 2026-12-19 the first Jira attempt failed and the retry two minutes later worked.
2. **Open Veil.** In Jira, open **Apps → Veil**. It opens on the Inspector, which reads "Nothing has crossed yet." Press **Start guided demo**, then **Begin**. Begin pairs your site with itself, so it needs a site administrator. You should see "Request for this run: DEMO-1" and a list of steps.
3. **Customer view** (left): press **Load sample file**, then **Allow questions under this policy**. The panel reads "58 records. 160 Secret values and 76 Sealed values detected. The file has not left your browser."
4. **Supplier view** (right): tick **Keep going until the agent stops**, then press **Next question from the agent**. Questions go out one at a time and small answers come back, such as "Exactly 0" and "5 or more". The agent ends with "Likely cause: The old session cookie is still sent after a refresh" and "Based on 3 answers. 0 bits of budget used." On a clean install on 2026-12-19 this took about a minute from the first press.

That is scene 1. It needs nothing else. How long the whole demo takes a person outside the project has not been measured.

<p align="center"><img src=".github/readme/shots/00-guided-demo-steps.png" alt="The Guided demo tab of the Veil page. 'This demo plays both sides of a support case on one site. You act as the customer and as the supplier.' 'Request for this run: DEMO-1.' A Steps list: the first step marked Next, 'Pair with the demo supplier' marked Done, the others Not yet, with buttons to open the Partners tab, the Schedule tab, the Inspector and What this proves." width="760"></p>

<p align="center"><sub>The Guided demo tab right after <b>Begin</b>, on the clean production install on <code>veil-partner</code>, 2026-12-19.</sub></p>

<details>
<summary><b>The guided demo, step by step</b></summary>

<br>

| Step | You do | You should see |
| --- | --- | --- |
| 1 | **Load sample file**, then **Allow questions under this policy** (customer view) | The record count and the number of Secret and Sealed values, then "The file has not left your browser." |
| 2 | **Next question from the agent** (supplier view), with "Keep going until the agent stops" ticked | Three questions, all free ("No cost"). Answers such as "Exactly 0" and "5 or more". Then "Likely cause" and the answers it rests on. A model line such as "No model answered this step. Claude is set up and is asked only when the checklist has no question left." |
| 3 | **Try to read the token** | The question is rejected before it leaves. "Nothing crossed, so the Inspector has no row for it." |
| 4 | **Try to look up an email address** | "Refused: the answer would depend on a Sealed field." The refusal is listed. Your budget does not move. |
| 5 | Optional: **Demo: ask a question about a Secret value** | The question costs 1 bit of the 16-bit budget, and the meter moves. |
| 6 | Supplier card: **Ask Demo supplier (this site) for a verified date**, then **Prepare and send** | Four progress lines, then "Within N working days — verified …", the lines on assignees, and "Development setup — not production-secure." If the request exists in Jira, a comment appears on it. Needs the sample supplier plan (below). |
| 7 | Optional: in Jira, add an issue with an estimate that blocks a task on the longest chain to the milestone (the page says which). Then press **Demo: run the daily check now** | "Now within M working days (was N)". Needs the sample supplier plan. |
| 8 | **Open the Inspector**, then **What this proves — and what it does not** | "What has crossed": the questions, answers, refusals and dates. Then the list of what Veil ensures and what it does not. |

**Your numbers may differ from ours.** The date depends on the plan and on who is assigned to each task. On `veil-dev` on 2026-12-18, with assignees, it was 14 working days, and 21 after the slip. With the seed script's sample plan, whose tasks have no assignee, expect 10, and 14 after the slip. The guided demo on `veil-dev` ended at 9 of 16 bits used.

**Reset demo** starts again with a new request key and a fresh budget. Everything that already crossed stays in the Inspector.

**The sample supplier plan (steps 6 and 7).** The date is computed from a milestone issue (default key `NWF-9`) and the issues that block it, each with an estimate, in Jira on your own site. The app does not create Jira issues. The tool that creates them is `node scripts/seed-demo.mjs --role supplier` (add `--slip` for step 7). It needs your Jira site name, email and API token as environment variables; `--dry-run` prints the plan without credentials or network. It never deletes anything.
<!-- OWNER: if judges get the plan another way, say so here. -->

</details>

### Between two real sites

The guided demo is the quick path. To run Veil between two sites you administer, as on `veil-dev` and `veil-partner`:

1. Install Veil on both sites.
2. On one site, open **Apps → Veil → Partners** and press **Create invitation**. It shows a one-time code and an address. On the other site, enter both under **Join with a code** and press **Join**.
3. Both sites show the same two fingerprints. Check they match, then press **The fingerprints match** on both sides.
4. Use the same ticket key on both sites. A question is scoped to the issue key, so the vendor's issue and the customer's request need the same key (for example `SUPP-2` on each).
5. On the vendor's issue, open the Veil panel through the issue's apps icon (**View app actions → Veil**). On a fresh install the panel is not open by default.
6. After the guided demo, the panel's partner picker defaults to "Demo supplier (this site)". Pick the real partner.
7. On the customer's side, press **Allow questions under this policy** in each new session. Until then, questions wait as "Waiting for you", even when "Answer allowed questions without asking each time" is ticked.

---

## The story, in chapters

Each chapter is one moment of one support ticket and one part of Veil. It starts with what happens, then shows a screenshot of that moment on a live site, then the diagram of the mechanism behind it, then explains both in plain words: how it works, what it guarantees, and where the guarantee stops.

Harbor Bank and Northwind are fictional. They are the cast of the film. The two Atlassian sites they run on are real: Harbor is `veil-dev`, Northwind is `veil-partner`. Each screenshot caption says which site it was taken on and when.

**Status words.** **Seen live** with a date means seen working on one of the two real Forge sites on that date. **Built and tested** means in this repository and covered by tests on stand-ins (fake stores and fake sites), but not yet seen on a Forge site. Other statuses say exactly how far a feature has been seen. The evidence for each row is in `CHECKLIST.md` and `docs/handover.md`.

### Prologue: can you attach your logs?

Every support ticket ends with the same five words: *can you attach your logs?*

Take Harbor Bank. Its customers keep getting logged out every few minutes. Its vendor, Northwind, asks for the browser trace. That file holds live session tokens, cookies, email addresses and request bodies. Daniel, Harbor's security lead, has two bad choices. Send it, and Northwind's support desk now holds secrets it never needed, and becomes part of Harbor's attack surface. Refuse, and the ticket stalls for weeks. Redaction by hand is slow and misses things. An AI agent on Northwind's side makes it worse: it wants the whole file in its context.

Then the fix needs Northwind's engineers, and Harbor wants a date it can rely on. Northwind will not open its task list, its estimates and its people to back one up. Harbor gets a status call and a promise.

Veil moves the question to the data, instead of the data to the question. **Answers cross. Data doesn't.**

<!-- LEAD: no screenshot here on purpose. This chapter is the problem, before Veil is installed; the diagram carries it. -->

<a href=".github/readme/diagrams/01-boundary.svg"><img src=".github/readme/diagrams/01-boundary.svg" alt="Two panels either side of a dashed boundary. Left, what stays with the data owner: file bytes, Secret and Sealed values, the supplier's plan, proof inputs and keys. Right, what crosses: questions, answers, refusals, signed heads, verified dates and closing records." width="900"></a>

<p align="center"><sub>Diagram 1. The boundary: what stays with the data owner, and what may cross.</sub></p>

**What the diagram shows.** A dashed line runs between two companies. Everything on the left stays with the company that owns it:

- **The file.** Its bytes and the records parsed from it. They exist only in the memory of the data owner's browser.
- **Secret values.** Tokens, cookies, `Authorization` headers, request bodies.
- **Sealed values.** Email addresses, user names, short codes, and any field Veil does not recognise.
- **The plan.** A supplier's tasks, estimates, people and the links between tasks.
- **The proof inputs** behind a verified date, and the salt that hides them.
- **The site's keys**, for signing and sealing messages. They live in Forge's secret store.

On the right is everything that may cross, and nothing else:

- **A question** (a *probe*), checked before any data is read.
- **An answer**: yes or no, one of at most eight ranges, or a pick from an approved list.
- **A refusal**, naming the rule that refused the question. Nothing is charged for it.
- **A history fingerprint** (a *signed head*): the size, root hash and time of a company's work history, signed.
- **A verified date**: a step on a fixed ladder of working days, with a zero-knowledge proof.
- **A closing record**: how many entries an exchange had, and the hash of the last one.

Each item that crosses is an *envelope* between two Forge sites: typed, signed, sealed and counted. Every crossing writes a row in the Inspector on both sites. An optional language model, if one is set up, gets ticket text and typed answers, never the file. The chapters below take each item in turn.

### 1. Both companies install Veil

Harbor and Northwind each install the same app on their own Atlassian site, from the same link. There is no Veil server in between and no shared database. Each site runs its own copy, with its own keys and its own records.

<p align="center"><img src=".github/readme/shots/01-install-success.png" alt="The Atlassian install dialog: 'Install Veil by Veil (Codegeist 2026 entry)'. Site: veil-partner.atlassian.net. 'This app will be added to:' Jira, Installation successful; Confluence, Installation successful. A yellow note: 'Only install apps from developers you trust.'" width="640"></p>

<p align="center"><sub>Installing from the share link onto <code>veil-partner</code>, 2026-12-19. The first Jira attempt failed; pressing <b>Install</b> again worked.</sub></p>

<a href=".github/readme/diagrams/02-architecture.svg"><img src=".github/readme/diagrams/02-architecture.svg" alt="One Atlassian site with Veil: a browser frame with the issue panel, portal panel, global page, engine worker and prover worker; a Forge backend with the resolver, the inbound web trigger, triggers, storage, Rovo modules and the graph connector. Outside: partner sites, optional model providers, freetsa.org, a partner domain and Teamwork Graph." width="900"></a>

<p align="center"><sub>Diagram 2. What one install puts on a site, and the only outside hosts its backend calls.</sub></p>

**What gets installed.** Veil is one Forge app. Forge is Atlassian's platform for apps that run on Atlassian's own cloud. One install puts two halves on a site.

**In the browser**, inside the sandboxed frame Forge gives an app, there are three screens built with React and the Atlassian Design System:

- **The issue panel**, on a Jira issue. This is where the counterparty, the side asking, works a ticket: its questions, the answers, its budget.
- **The portal panel**, on a Jira Service Management request. This is where the data owner opens a file and approves or declines questions.
- **The Veil page**, a Jira global page under **Apps → Veil**. It holds the Inspector, Partners, Policy, History, Schedule, the Agent Gate, the Process record, "What this proves" and the guided demo.

Two background workers run beside them. The **engine worker** parses the file and answers questions; the file stays there. The **prover worker** builds zero-knowledge proofs with snarkjs.

**In the Forge backend** (Node 22 functions on Atlassian's cloud):

- **One resolver function.** The browser calls it for the gate, the ledger, the history log, the schedule, proofs, the Inspector, partners and the agent. It accepts typed answers and proofs, never file bytes.
- **An inbound web trigger.** This is the address a partner site posts envelopes to. It checks each one before anything runs (chapter 2).
- **Triggers.** Jira issue events become history entries. A scheduled trigger runs the daily date check, retries the outbox and requests the public time stamps.
- **Forge storage** for the ledger, transcript, history and partners, and the **secret store** for the site's keys.
- **Rovo modules**: an agent with two actions, and four tools for outside AI clients (chapter 7).
- **A Teamwork Graph connector** that writes one object per verified date, only after an administrator connects it (chapter 8).

**Where the backend can reach.** Only these hosts: partner sites' web triggers, three optional model providers, `freetsa.org` for time stamps, and a partner's own domain for one identity file. The proving files ship inside the app and load from its own origin; there is no outside static host. The exact scopes and network entries are under [What the install screen shows](#what-the-install-screen-shows).

**Seen live.** On 2026-12-19 the development install on `veil-partner` was removed and Veil was installed again from the share link. Jira and Confluence both installed (Jira on the second try). Apps → Veil opened on the Inspector, and the guided demo's first scene ran to its diagnosis.

### 2. Harbor and Northwind pair, once

Before any question can cross, the two sites must know each other. Northwind's administrator creates an invitation. Harbor's administrator joins with its code. Both read out two short fingerprints and confirm they match. That is done once per partner, not once per ticket.

<p align="center"><img src=".github/readme/shots/02-pairing-code.png" alt="The Partners tab of the Veil page. 'This site 9b142c9c0bdb8ddf'. 'Invite a partner': an optional 'Let a partner check you by domain' field, a 'Create invitation' button, then 'Share this code and address with your partner. The code expires in 10 minutes.' and 'Code R2D55BSYSCXP'." width="820"></p>

<p align="center"><sub>The Partners tab on <code>veil-partner</code> (production install), 2026-12-19, after <b>Create invitation</b>. The code is single-use and expired ten minutes later. The address line under it is cropped out.</sub></p>

<a href=".github/readme/diagrams/06-envelope.svg"><img src=".github/readme/diagrams/06-envelope.svg" alt="The envelope fields, signing with Ed25519 and sealing with X25519, HKDF and ChaCha20-Poly1305, and the fixed order in which the inbound web trigger checks it." width="900"></a>

<p align="center"><sub>Diagram 6. The envelope every message travels in, and the order in which the receiving site checks it.</sub></p>

**Pairing.** Each site has two keys of its own: one for signing (Ed25519) and one for sealing (X25519). The invitation carries a one-time **pairing code** of 12 characters, valid for 10 minutes, and the address of the inviting site's web trigger. The pairing messages are not sealed yet, because the sites do not know each other's keys. Instead they carry a check value (an HMAC) made with the pairing code, so only someone holding the code can join. Each site then shows two **fingerprints**: 16 hex characters derived from each site's keys. If someone had swapped a key in transit, the fingerprints would differ. The people compare them, by phone or chat, and confirm only if they match. When the pair is confirmed, each site sends the other a signed **history fingerprint** (chapter 9).

A partner can also be checked by domain instead of by fingerprints. Veil signs a small file, `/.well-known/veil-identity.json`, which the partner publishes on its own domain. The other side fetches it once. This is the **domain-bound identity**.

**The envelope.** After pairing, every message between the two sites is one envelope. Its fields are a version, a unique id, the sender and recipient, a sequence number, a type, a body and a signature. The type is one of: probe, answer, head, proof, disclosure or control. The body is **sealed** to the partner's key: a fresh X25519 key agreement, HKDF-SHA256 to derive a key, then ChaCha20-Poly1305 encryption. Only the partner can open it. The whole envelope is **signed** with the sender's Ed25519 key, so it cannot be changed or forged on the way.

**The checks, in order.** The receiving site's web trigger checks seven things before it opens the body. The raw size is at most 64 KB. It decodes as an envelope. It is addressed to this site. The sender is a known, active partner. The signature verifies. The sequence number is newer than the last one. The id has not been seen in the last 7 days. If any check fails, the envelope is dropped and nothing runs. A sender may post at most 120 envelopes a minute.

**The outbox.** A site sends one envelope at a time to each partner and waits for it to be accepted. If the partner does not answer, it retries after 30 seconds, doubling the wait up to an hour, and gives up after 24 hours.

**What this does not cover.** Pairing proves you are talking to whoever held the code and showed the matching fingerprint; it does not tell you who that company is. Partners are shown by short ids, such as "facadb16…", unless a domain identity is set up. Site keys are held in Forge's secret store, without hardware protection. If a partner uninstalls and reinstalls Veil, it gets new keys and a new identity. Its old tickets stay bound to the old identity, and a question on one of them is refused ("this ticket is shared with a different partner"). On 2026-12-19 the re-test needed a new ticket for that reason. The app does not yet offer a way to rebind an old ticket.

| Feature | Status |
| --- | --- |
| Pairing between two sites with a one-time code (12 characters, valid 10 minutes) | Seen live 2026-12-17 (two development installs) and 2026-12-19 (a production install paired with a development install) |
| Signed, sealed envelopes between sites, checked by the inbound web trigger | Seen live 2026-12-18 and 2026-12-19, in the two-site questions |
| Domain-bound partner identity (`/.well-known/veil-identity.json`) | Built and tested; no real domain fetched |

### 3. Daniel opens the file, and it stays in his browser

Daniel opens Harbor's support request in Jira Service Management and drops the trace into the Veil panel. Nothing is uploaded. A worker in his browser reads the file, turns it into labelled rows and counts what it found.

<p align="center"><img src=".github/readme/shots/03-customer-file-loaded.png" alt="The customer view: 'Share a file without sending it', 'This file stays in your browser. Only answers to approved questions leave.', a drop box with 'Choose a file' and 'Load sample file', then 'trace.sample.har · 59.9 KB · SHA-256 db3451dc3c25', '58 records. 160 Secret values and 76 Sealed values detected. The file has not left your browser.', 'Detection is automatic and may miss things. Review the labels before continuing.' and the start of the Policy form with the Strict preset." width="440"></p>

<p align="center"><sub>The customer view of the guided demo on the clean production install on <code>veil-partner</code>, 2026-12-19. The same counts appeared on a real service request on <code>veil-dev</code> on 2026-12-18 and 2026-12-19.</sub></p>

<a href=".github/readme/diagrams/13-inputs.svg"><img src=".github/readme/diagrams/13-inputs.svg" alt="Seven sources with their schema ids (HAR, line logs, Zendesk, Freshdesk, ServiceNow, Jira issues, Confluence pages) feed a browser engine that parses, coerces, labels and evaluates; only typed answers leave." width="900"></a>

<p align="center"><sub>Diagram 13. The kinds of file Veil reads, each under a versioned schema, inside the data owner's browser.</sub></p>

**What Daniel saw.** The file is `trace.sample.har`, a browser trace (HAR) made for the demo. The panel shows its size and the start of its SHA-256 hash, so Daniel can tell later which file answered. Then the counts: 58 records, 160 Secret values and 76 Sealed values. Then two warnings. Detection is automatic and may miss things. And, in the demo, the sample file was loaded in this browser and not uploaded.

**How it works.** The file is read by the **engine**, a worker thread in Daniel's browser. The engine does four things:

1. **Parse.** It reads the file into records in memory, in chunks, up to 50 MB.
2. **Coerce.** It fits every value to the file's **schema**, a versioned description of which fields exist and what type each has. A field the schema does not list is dropped.
3. **Label.** It gives every field one of three **labels**:
   - **Public**: structure the owner is willing to show, such as method, path, status code and timings. Answers about it are free.
   - **Secret**: high-entropy values such as tokens, cookies, `Authorization` headers and request bodies. They can be asked about only in three narrow forms, and each answer costs bits (chapter 5).
   - **Sealed**: low-entropy or personal values such as email addresses, user names, short codes and query values, and any field Veil does not know. Nothing about them ever leaves.

   The schema gives each field a default label, and the owner's policy can change it. **Detectors** look at each value as it is parsed. Something that looks like a token becomes Secret. A detector can raise a label, never lower one.
4. **Evaluate.** It answers only the questions the gate has released, and returns only the typed answer.

The engine is wired in one file, `static/shared/engine.ts`. The Forge backend cannot even import the parsers or the evaluator: a lint rule fails the check if code under `src/` tries. No resolver takes file content.

**The schemas.** Each kind of input has a versioned schema id, so a change to labels or fields is a new version, never an edit in place:

| Input | Schema | Notes |
| --- | --- | --- |
| Browser trace (`.har`) | `har/1` | Requests, headers, timings |
| Line logs (`.log`, `.txt`) | `lines/1` | Time, level, component, message |
| Zendesk ticket export | `zendesk-tickets/1` | JSON, NDJSON or CSV; also XML |
| Freshdesk ticket export | `freshdesk-tickets/1` | JSON or CSV |
| ServiceNow incident export | `servicenow-incidents/1` | JSON or CSV; also XML |
| Jira issues | `jira-issues/1` | Read in the browser as the signed-in user, for the Agent Gate (chapter 7) |
| Confluence pages | `confluence-pages/1` | Read the same way |

The **support-desk exports** are files a desk already lets you download. Veil reads them in the browser; it does not call the desks' APIs. Excel files (`.xlsx`, first sheet) and Windows-1252 CSV are read too. XML with a document type or entity declarations is refused, a standard defence against XML attacks. An export may hold up to 50,000 tickets; a larger one is refused, never cut. Jira and Confluence snapshots are read up to 5,000 records.

**The policy.** Under the file, the owner sets a policy for the ticket: the kind of file, any label changes and the budget. Chapter 6 explains the presets and the dry run.

**What this does not cover.** Protection depends on labels. Anything marked Public can be revealed, and automatic detection can miss things. Short or guessable values are protected only when Sealed. The owner's device must not be compromised.

| Feature | Status |
| --- | --- |
| Browser engine: HAR parser, labels and detectors, local evaluation in a worker | Seen live 2026-12-18 and 2026-12-19 |
| Portal panel on a real Jira Service Management request | Seen live 2026-12-18 and 2026-12-19 (requests SUPP-1 and SUPP-2 on `veil-dev`) |
| Line-log parser | Built and tested |
| Support-desk exports as schemas: Zendesk, Freshdesk and ServiceNow (JSON, NDJSON, CSV) | Built and tested |
| More desk formats: Zendesk and ServiceNow XML, Excel (`.xlsx`, first sheet) and Windows-1252 CSV | Built and tested; no real export seen |

### 4. Northwind's agent asks small, typed questions

Priya, at Northwind, never gets the file. Under **Diagnose** on her copy of the ticket, she ticks **Keep going until the agent stops** and presses **Next question from the agent**. A diagnostic agent on her side picks a question, sends it to Harbor's site, waits for the answer, and picks the next. Each question is a short line in a small language, and each answer is a range or a yes or no.

<p align="center"><img src=".github/readme/shots/04-two-site-diagnosis.png" alt="A Jira issue titled 'Harbor Bank: users are being logged out every few minutes (their request SUPP-1)'. The Veil panel shows 'Likely cause: The old session cookie is still sent after a refresh', what to check, and the three questions it rests on with their answers: 'Between 5 and 19', 'Exactly 0' and 'Exactly 0'. Then 'Based on 3 answers. 0 bits of budget used.'" width="700"></p>

<p align="center"><sub>Northwind's issue panel on <code>veil-partner</code>, 2026-12-18. The three questions crossed to <code>veil-dev</code> and the answers came back.</sub></p>

<a href=".github/readme/diagrams/03-probe-lifecycle.svg"><img src=".github/readme/diagrams/03-probe-lifecycle.svg" alt="Sequence across the boundary: the counterparty asks, the data owner's gate types and charges the probe, the browser engine evaluates it, the answer is released on a tick, and both Inspectors get a row." width="900"></a>

<p align="center"><sub>Diagram 3. One question's life, from Northwind's panel to Harbor's browser and back.</sub></p>

**What Priya saw.** Three questions and three answers. The first asks how many requests failed with status 401, as a range: "Between 5 and 19". The second asks how many failed with a server error: "Exactly 0". The third asks how many 401s did *not* follow a token refresh within a minute: "Exactly 0". From those three, the agent concludes that the 401s come right after token refreshes. Its likely cause: the old session cookie is still sent after a refresh. All three answers were free, because they read only Public fields.

**The probe.** Each question is a **probe**, written in Veil's **probe language**:

```
from requests where status == 401 return count() in buckets [0, 1, 5, 20]
```

Read it as: from the requests in the file, keep those with status 401, count them, and say which range the count falls in. The edges `[0, 1, 5, 20]` make the ranges "exactly 0", "1 to 4", "5 to 19" and "20 or more". Nothing else can come back.

The language is **closed**. A probe can only filter records, compare fields, and return one of a few fixed **answer forms**:

- **Yes or no**: `exists()` (is there such a record?) or `same(first.f, last.f)` (is a field the same on the first and last record?).
- **A range**: `count()` placed into **buckets**, at most 8 ranges.
- **A pick from an approved list**: a value from a fixed **dictionary** the owner approved, at most 16 entries, where entry 0 means "none or not in the list".
- **One of those per group**: `group by` a field, at most 8 groups including "other".

It cannot return a row, a string or a raw number. A probe is at most 2,000 characters. The condition `after(kind == "token_refresh", within 60000ms)` used above is true for a request that came within 60 seconds after a token refresh; the window is at most 60 seconds.

**The life of a probe**, as the diagram shows it:

1. The agent's **planner** picks the next probe from a pack written for this kind of file (chapter 7).
2. Northwind's site signs and seals it into an envelope and posts it to Harbor's web trigger.
3. Harbor's site checks the envelope in the order shown in chapter 2.
4. Harbor's **gate** reads the probe text and the schema, works out the probe's label and cost, applies the release rule and the budget, and charges the ledger (chapters 5 and 6). All of this happens before the file is touched.
5. If the gate refuses, the refusal is recorded and sent back, and nothing is charged.
6. If it releases, the question appears in Daniel's panel. His browser repeats the gate's decision, runs the probe in the engine, and checks that the answer has the declared form.
7. The answer waits for the next **release tick**.
8. Harbor's site records the answer in the transcript and sends it back, signed and sealed.
9. Northwind's panel shows the answer and its cost.
10. Both sites write a row in their Inspector for every crossing.

**The release tick.** Answers leave only at fixed 2-second ticks, at most 4 per tick. Evaluation must finish within 1.5 seconds. So the moment an answer leaves says little about how long the engine took, or what it found. Which tick an answer used is visible.

**Withheld answers.** If Daniel declines a released question, or the engine fails or times out, no answer leaves. The question is shown as **withheld**, and its cost still counts (chapter 6).

**How long it takes.** On 2026-12-19 a 1-bit question crossed from a production install to a development install and came back in about 11 seconds. Over five timed runs with the customer's tab visible, the median from Send to answer was about 17 seconds, just above the 5 to 16 second target. One run took 66 seconds, because of a gap in how the customer's page wakes up to check for questions; that gap is still open. A question sent while the customer's tab was hidden waited until the tab was shown and was answered 3 seconds later. Nothing was withheld.

**What this does not cover.** The answers are not proven to be computed honestly: a dishonest data owner could change the engine. The transcript shows what was asked and answered, not that an answer is correct.

### 5. The gate decides from the words alone

The agent's checklist is careful. A person, or a less careful agent, might not be. Priya tries two questions that would leak. One asks for the session token itself. The other asks whether a particular email address appears in the file. Neither gets an answer, and neither costs anything.

<p align="center"><img src=".github/readme/shots/05-refused-sealed.png" alt="The Inspector drawer for crossing 10: 'Question refused · 12/18/2026, 4:23:34 PM · No cost', 'Rule: sealed-dependency', the question exactly as received, from requests where query(&quot;email&quot;) == &quot;ana@harbor.example&quot; return exists() as bool, and under 'How it was checked' a red box: 'Refused: the answer would depend on a Sealed field.'" width="820"></p>

<p align="center"><sub>Harbor's Inspector on <code>veil-dev</code>, seen in the re-test on the night of 2026-12-18: the drawer for the email question asked that afternoon. <code>ana@harbor.example</code> is a made-up address in the sample trace.</sub></p>

<a href=".github/readme/diagrams/04-labels-and-cost.svg"><img src=".github/readme/diagrams/04-labels-and-cost.svg" alt="Public, Secret and Sealed labels with the release rule, the three declassifiers exists, same and bucketed count, and a table of answer forms with their cost in bits." width="900"></a>

<p align="center"><sub>Diagram 4. The three labels, the three narrow forms through which a Secret may say anything, and what each costs.</sub></p>

**What the drawer shows.** The Inspector keeps every question exactly as it arrived. This one asks whether any request has the query parameter `email` equal to a given address. Email is a Sealed field. So the gate refused it, under the rule named `sealed-dependency`, and charged nothing. No answer left, because none was ever computed.

**The gate.** The **gate** is Veil's type checker and release rule. It runs on the data owner's site and decides two things about each probe: may its answer leave, and what does it cost? It decides from two inputs only, the probe's text and the schema. Its code (`decide` in `packages/core/src/gate/decide.ts`) takes the probe, the schema and the ledger account, and never any data. So the same probe gets the same decision for every file. A refusal says nothing about what the file holds.

**How it labels a question.** A probe's label is the highest label of any field it reads, in this order: Public, then Secret, then Sealed. That includes fields read only inside its `where` filter. This is called **implicit flow**. For example:

```
from requests where header("authorization") == "Bearer abc" return exists() as bool
```

returns only yes or no, but the answer depends on a Secret header, so the answer is Secret.

**The release rule.**

- A **Public** answer is released, at no cost, in any answer form.
- A **Secret** answer is released only through one of three **declassifiers**: `exists`, `same`, or a bucketed `count`. Each has a small, fixed number of possible answers.
- A **Sealed** answer is always refused.

**Why the token question never even leaves.** The probe language has no way to return a value. A question that asks for the token itself cannot be written. Northwind's own panel rejects it before it is sent, so nothing crosses and no row is written. The guided demo's **Try to read the token** button shows this.

**Checking as you type.** The compose box on the asker's side runs the same gate on the asker's own copy of the schema. It shows a question's cost, or the rule that would refuse it, before anything is sent.

**Asking for a cheaper form.** When a question would cost a lot, the data owner can press **Ask for a cheaper form** instead of answering it. Veil works out one cheaper form of the same question from the question and the owner's policy, never from the file, and sends it to the asker. This is a **least-disclosure request**. The asker's site accepts it only if it costs no more under the asker's own schema, and only once per question. Pressing it fills the asker's question box; the asker still decides whether to send it. The first question keeps its cost. The request itself costs 0 bits and is listed in both Inspectors.

**Saying it in English.** Under **Or say it in English**, a person can type a sentence. If a model provider is set up, **Draft a question** turns it into a probe and reads it back in plain words. The model receives only the sentence, at most 400 characters, and the schema. The probe it drafts still goes through the gate. A "This asks for less" hint suggests a cheaper form while composing.

| Feature | Status |
| --- | --- |
| Probe language: closed grammar, a type checker that tracks implicit flow, a cost function | Seen live 2026-12-18 |
| Gate: release rule, refusals that name their rule, fixed 2-second release ticks | Seen live 2026-12-18; the refusal drawer with its rule and "No cost" seen in the re-test |
| Compose box that shows cost or the refusing rule before sending | Built and tested |
| English-to-probe drafts and "This asks for less" | Built; seen in a local browser with a stand-in for Forge, not on a site |
| Least-disclosure requests: **Ask for a cheaper form** | Built and tested; not yet sent between two sites |

### 6. Every Secret answer has a price

Priya has a theory: the client keeps sending its old session cookie. Only a Secret field can confirm it. So she asks one yes-or-no question about the cookie: is the cookie on the first API call the same as on the last? The answer is "No". It costs 1 bit, whatever the answer was, and both companies' meters move by exactly that.

<p align="center"><img src=".github/readme/shots/06-one-bit-answer.png" alt="Northwind's Veil panel: 'Ask your own question' with the kind of file har/1, an English box reading 'is the 401 burst after token refresh?', a probe box, 'Try on a synthetic file: Runs here, on a made-up file built from the kind of file and a seed. It costs no budget and is not recorded.', and under Answers: from requests where kind == &quot;api&quot; return same(first.header(&quot;cookie&quot;), last.header(&quot;cookie&quot;)) as bool, answer 'No', cost '1 bit'." width="700"></p>

<p align="center"><sub>Northwind's panel on <code>veil-partner</code> (production install), ticket SUPP-2, 2026-12-19. The cookie question crossed to <code>veil-dev</code> (development install) and came back in about 11 seconds.</sub></p>

<a href=".github/readme/diagrams/05-ledger.svg"><img src=".github/readme/diagrams/05-ledger.svg" alt="A ticket account at 5 of 16 bits used, the rules of charging, and six example questions with label, decision, charge and balance." width="900"></a>

<p align="center"><sub>Diagram 5. The ledger: one account per ticket and one per partner, charged before evaluation, never refunded. The rows are an example.</sub></p>

**What a bit is.** A **bit** is the information in one yes-or-no answer. Veil measures what may leak about Secret values in bits, because it can be counted before any answer exists. The **cost** of a question is the number of bits needed to tell all its possible answers apart:

```
cost = ceil(log2(number of possible answers))
```

A yes or no has 2 possible answers, so it costs 1 bit. A count in 3 or 4 ranges costs 2 bits; in 5 to 8 ranges, 3 bits. A grouped answer costs that much for each group. A Public answer always costs 0. A Sealed one is refused, so it has no cost. The cost is fixed by the answer form, before evaluation. It never depends on the answer.

**The budget.** A **budget** is the most bits that may be released to one partner. There are two, and every charge is taken from both at once:

- **Per ticket**: 16 bits by default, at most 64.
- **Per partner**, across all tickets: 64 bits by default.

Only a site administrator can raise a budget. A Secret question that would cost more than what remains is refused ("Refused: this would cost more than the budget that remains."). Public questions still run.

**The ledger.** The **ledger** is the record of every release and refusal for one partner and ticket, with the running total. Three rules make it safe:

1. **Charged before evaluation.** The bits are taken when the gate releases the question, before the file is read.
2. **Never refunded.** If the answer is declined, fails or times out, it is shown as withheld and the cost still counts. So the balance cannot tell anyone whether evaluation failed.
3. **Fixed by the question.** Because the price depends only on the question, the balance cannot depend on the data.

**What a budget guarantees.** With a budget of B bits, the chance of guessing a Secret value rises by at most a factor of 2^B. For a random 128-bit token and the default 16 bits, the chance of guessing it stays at or below 2^-112. A short or guessable value, such as a 4-digit code, gets no such protection; that is why such fields are Sealed.

**Trying a question for free first.** The screenshot shows **Try on a synthetic file**. This runs the question, on the asker's own device, against a made-up file built from the schema and a seed number. It costs no budget, sends nothing, and is not recorded. Its answer says nothing about the customer's file. It is a way to check a question does what you mean before paying for it. This is the **synthetic twin**.

**Policy presets and the dry run.** The data owner's policy form offers three **presets**:

- **Strict**: Secret fields are treated as Sealed, and the budget is 0. Only questions about Public fields are answered.
- **Standard**: the schema's labels and a budget of 16 bits.
- **Wide budget**: the standard labels and 64 bits, the ticket maximum. A budget above the stored one still needs a Jira administrator.

A preset only fills the form; nothing is saved until you press save. A **dry run** sends sample questions through the real gate and the real ledger arithmetic under the draft policy, before it is saved. It takes no file and stores nothing.

**Seen live on 2026-12-19.** After the cookie answer, Northwind's meters read "This ticket 1 of 16 used", "This partner 1 of 64 used" and "1 bit received in answers". Harbor's panel read "Cost: 1 of your 16 budget" and "Answer: No".

**What this does not cover.** Budgets apply per partner and per ticket. Two partners can pool what they learn, and one partner can spread questions across several tickets about the same file. A budget has not yet been run to its limit on a live site.

| Feature | Status |
| --- | --- |
| Ledger: per-ticket and per-partner budgets in bits, charged before evaluation, never refunded | Seen live 2026-12-18; the asker's own ticket meter seen 2026-12-19 |
| A spent budget: "Refused: this would cost more than the budget that remains." | Built and tested; not yet run to the limit on a live site |
| Policy presets (Strict, Standard, Wide budget) and a dry run | Seen live 2026-12-17 |
| Synthetic twin: try a question on a generated file first, at no cost and with no record | Built and tested; the box is on screen, a run not seen live |

### 7. An agent that never reads the file

Look again at who asked the questions. Not Priya: an agent on Northwind's side. It chose each question from the answers so far, and stopped when one cause was left. It did this without a language model, and without ever seeing a byte of the file.

<p align="center"><img src=".github/readme/shots/07-agent-likely-cause.png" alt="The supplier view: 'Diagnose without the file'. Partner: 'this site, over a loopback link', meters 'This ticket 0 of 16 used' and 'This partner 0 of 64 used', '0 bits received in answers'. Diagnose: 'No model answered this step. Claude is set up and is asked only when the checklist has no question left.' A 'Next question from the agent' button, 'Keep going until the agent stops' ticked, then 'Likely cause: The old session cookie is still sent after a refresh', what to check, and the answers it rests on." width="440"></p>

<p align="center"><sub>The supplier view of the guided demo on the clean production install on <code>veil-partner</code>, 2026-12-19, about a minute after the first press.</sub></p>

<a href=".github/readme/diagrams/09-agent.svg"><img src=".github/readme/diagrams/09-agent.svg" alt="A deterministic planner takes a probe pack, the gated history and the budget left, and returns the next question or a diagnosis. Optional models above it only suggest. The rovo:mcp tools go through the same gate. The file is never an input." width="900"></a>

<p align="center"><sub>Diagram 9. The agent: a planner that picks questions, optional models that only suggest, and the file that is never an input.</sub></p>

**The planner.** The heart of the agent is a **deterministic planner** (`packages/core/src/agent/planner.ts`). It takes three inputs:

- **A probe pack**: a JSON file, written for one kind of file, that lists the possible causes and the questions that tell them apart. Packs live in `packs/`: one for the demo, and one each for Zendesk, Freshdesk and ServiceNow exports. The agent loads the pack that matches the file's schema.
- **The gated history**: the questions asked so far and their typed answers. Nothing else.
- **The budget left**, from the ledger.

From those it picks the question that best separates the causes still in play, preferring free questions. When one cause is left, it stops and gives a **diagnosis**: a likely cause, what to check, and the answers it rests on. It asks at most 20 questions per run. The same inputs always give the same next question.

**Models are optional.** A **model provider** can be set up by the site owner: the Claude API, Nebius Token Factory or the Meta model API. A model only suggests. It receives ticket text, the probe pack and the typed answers, never the file. Its suggestions are still probes, so the customer's own gate types, charges or refuses them. Each provider has a daily spend cap ($2, $2 and $1). The model line in the panel always says whether a model answered. The production app behind the install link has a Claude key set, so its line reads "Claude is set up and is asked only when the checklist has no question left." If the checklist does run out on your site, ticket text and typed answers are sent to Anthropic. With no model at all, the app works the same way.

**Why the file cannot reach a model.** A provider's input has the type `GatedHistory`, which has no place for file content. The backend cannot import the parsers or the evaluator. A protected test, `test/contracts/model.input`, checks this.

**The Rovo agent.** Rovo is Atlassian's AI assistant. Veil declares a Rovo agent with two actions: `veil-next-probe` asks the planner for the next question, and `veil-ask-probe` sends one. A person could then run the diagnosis from Rovo chat. Rovo chat was not available on `veil-dev` when it was tried on 2026-12-18 and 2026-12-19, so this has not been seen.

**Tools for outside AI clients (MCP).** Veil also declares four tools through Atlassian's MCP endpoint (`rovo:mcp`), for an outside AI client such as a coding assistant. They check a draft question, send a question, list answers and list verified dates. They use the same resolvers and the same gate, with at most 20 sends an hour. Connecting a client hands it the answers and dates your site already holds. On 2026-12-19, before the reinstall, the admin page for Veil on `veil-partner` showed "Expose tools to MCP-compatible apps" as Disabled. The tools have not been called through Atlassian's endpoint.

**The Agent Gate.** The same idea works on a company's own Jira and Confluence. The **Agent Gate** tab ("Let an agent ask about your issues") reads issues or pages in the browser, as the signed-in person, into a snapshot under the `jira-issues/1` or `confluence-pages/1` schema. An agent can then ask typed questions about them, through the same gate and budget, without receiving the issues. It reads up to 5,000 records and has not been run against a real search.

| Feature | Status |
| --- | --- |
| Deterministic planner over a probe pack, ending in a likely cause and the answers it rests on | Seen live 2026-12-18, between the two sites; 2026-12-19 on a clean production install |
| Probe packs per schema (demo, Zendesk, Freshdesk, ServiceNow) | Built and tested; the demo pack seen live |
| Optional model providers (Claude API, Nebius Token Factory, Meta model API) that receive ticket text, the pack and typed answers, never the file | Built and tested; no model call seen from the app |
| Rovo agent with two actions (`veil-next-probe`, `veil-ask-probe`) | Built; not seen, because Rovo chat was not available on the site |
| Partner query tools through `rovo:mcp` (check, send, answers, dates; at most 20 sends an hour) | Built and tested; not called through Atlassian's MCP endpoint |
| Agent Gate: typed questions over Jira issues and Confluence pages, read in the browser as the signed-in user | Built and tested; not run against a real search |

### 8. Harbor asks for a date

The cause is found. The fix needs Northwind's engineers, and Harbor wants to know when. Daniel asks for a verified date. Northwind's browser reads its own plan from Jira, works out the earliest finish, and builds a proof. Harbor's site checks the proof and shows a date, without seeing a single task, estimate or name.

<p align="center"><img src=".github/readme/shots/08-verified-date.png" alt="The 'Verified date: ask as the customer, send as the supplier' card with milestone NWF-9. 'Sent: within 14 working days.' Then 'Within 14 working days — verified 12/18/2026, 4:40:37 PM', 'A workable plan exists in Demo supplier (this site)'s recorded tasks. This is not a delivery guarantee.', the lines on assignees and what the date does not show, 'Development setup — not production-secure.' and the instructions to see the date change." width="820"></p>

<p align="center"><sub>The guided demo on <code>veil-dev</code>, 2026-12-18, where one site plays both companies.</sub></p>

<a href=".github/readme/diagrams/08-verified-date.svg"><img src=".github/readme/diagrams/08-verified-date.svg" alt="Supplier side: plan, commitment, witness and a Groth16 proof built in the browser. Customer side: ten checks in order, ending with the Groth16 verification. What crosses: the proof, commitment, milestone, step, signed head and inclusion and consistency proofs." width="900"></a>

<p align="center"><sub>Diagram 8. A verified date: six steps on the supplier's side, ten checks on the customer's.</sub></p>

**What Daniel saw.** "Within 14 working days — verified", with the time it was checked. Under it, in plain words, what that means and what it does not: a workable plan exists in the supplier's recorded tasks; this is not a delivery guarantee; the plan uses the recorded assignees; and the proof system uses a development setup.

**On the supplier's side** (Northwind), in six steps:

1. **Snapshot.** The browser reads the **milestone** issue, the issues that block it (Jira "Blocks" links), their estimates and their assignees, from Northwind's own Jira, as the signed-in person. This is the **task graph**. It stays in the browser.
2. **Plan.** It works out the earliest finish of a feasible plan: every task starts after its blockers, and no assigned person works on two tasks at once.
3. **Pick the step.** It picks the smallest step on the **ladder** that the plan meets. The ladder is fixed: 3, 5, 7, 10, 14, 21, 28, 42 or 56 working days. A date is always one of these nine steps, so it says little about the exact plan.
4. **Commit.** It makes a **commitment**: a Poseidon hash of the tasks, the links and a random salt. The commitment fixes the plan without showing it. A snapshot entry is added to Northwind's history log (chapter 9).
5. **Prove.** In a worker, it builds a **zero-knowledge proof** with Groth16. Before proving, it checks the circuit and key files against pinned SHA-256 hashes.
6. **Send.** It checks its own proof, charges 4 bits, and sends one envelope.

**What a zero-knowledge proof is.** It is a short piece of data that convinces anyone holding a public key that a statement is true, without showing the inputs. Here the statement is: "the plan behind this commitment has a feasible finish within this step". The rules of that statement are written as a **circuit** in Circom 2, a language for such statements. **Groth16** is the proof system, run by snarkjs. The circuit Veil uses by default is the **staffed circuit** (`circuits/schedule_bound_staffed.circom`): up to 64 tasks and 128 links, 86,820 constraints. It adds the rule that no assigned person works on two tasks at once. An earlier **parallel circuit** assumed tasks could all run in parallel; dates made with it still verify and keep their own wording.

**What crosses.** Only the proof, the commitment, the milestone key, the step, Northwind's signed history head, and the inclusion and consistency proofs that tie the snapshot to that head (chapter 9).

**On the customer's side** (Harbor), the site runs ten checks in order before it stores anything:

1. The envelope passes the checks in chapter 2.
2. Harbor actually asked for this date.
3. It is not a replay of an earlier proof.
4. The history head's signature verifies.
5. The head extends the one Harbor already holds.
6. The snapshot entry is in that head.
7. It is fresh enough.
8. The milestone matches the request.
9. The step is on the ladder.
10. The Groth16 proof verifies against the verification key.

Then Harbor's site shows the date, writes one comment on the linked Jira request, and lists it in both Inspectors. If any check fails, Harbor's own Inspector gets a local row with a reason code, and Northwind is told nothing.

**What it costs.** The plan is Northwind's data, so the date is charged on Northwind's side, against its budget for Harbor: 4 bits for each newly disclosed step, because the ladder has nine steps and log2(9) rounds up to 4.

**The Teamwork Graph object.** Teamwork Graph is Atlassian's shared map of work across its products. Veil can write one object per verified date, with the same facts as the Jira comment, so it shows up beside other work. Nothing is written until an organisation administrator connects it. Such an object is readable by every user of the workspace, including people who cannot open the issue.

**How long proving takes.** On 2026-12-18, on `veil-dev`, the staffed proof took 21.9 seconds to build in the browser the first time and 11.1 seconds the second time. From the press to "Sent" took 32.4 and 20.1 seconds. These are single runs, timed by hand.

**The development setup, and the ceremony.** Groth16 needs a one-time **setup** that makes the proving key and the verification key. Whoever runs the setup alone could keep a secret from it and forge proofs. This build uses a **development setup**, run by the project, so it is **not production-secure**, and the app says so on every date. The fix is a multi-party **ceremony**, where several people each add randomness and only one of them needs to be honest. The tooling for it is built and a rehearsal has been run. No production key exists, and the pinned key is still the development key.

**What a staffing-aware date shows, and what it does not.** It shows that a feasible plan exists, consistent with the recorded plan and its assignees, in which every task starts after its blockers and no assigned person works on two tasks at once. It does not show that the assignees are right, that unassigned tasks can run alongside other work, or that anyone will work to the plan. Estimates can be wrong, and a supplier could leave tasks out. A verified date is not a delivery guarantee.

| Feature | Status |
| --- | --- |
| Verified date: Groth16 proof built in the supplier's browser, checked in a Forge function | Seen live 2026-12-18, in the guided demo, where one site plays both companies; not yet between the two real sites |
| Staffing-aware proofs, on by default (`BOUND_CIRCUIT = 'staffed'`); dates from the parallel circuit still verify | Seen live 2026-12-18, in the guided demo |
| Staffing planner and a local "With staffing" card on the supplier's side | Built and tested |
| A Jira comment on the customer's request for each date | Seen live 2026-12-17, with the earlier parallel circuit (10 working days) |
| Teamwork Graph objects: one per verified date, after an organisation administrator connects | Built; inert until connected, never seen |
| Multi-party trusted-setup ceremony tooling and a rehearsal | Tooling only; the pinned key is still the development key |

### 9. The history behind the date, and the slip

The next day a new task lands in Northwind's Jira: a database migration that blocks part of the fix. Northwind's plan now takes longer. Veil notices, Northwind proves again, and Harbor's date moves from 14 to 21 working days. Harbor never sees the new task. It sees a new step, a new signed head, and proof that Northwind's history only grew.

<p align="center"><img src=".github/readme/shots/09-supplier-inspector.png" alt="Northwind's Inspector on the Veil page: 'Everything sent to or received from facadb16…. If it isn't listed here, it didn't cross.' A partner picker and ticket-key filter, then 'What has crossed': rows 0 and 1 'History fingerprint exchanged' (No cost), row 2 'Question sent' (No cost), row 3 'Question refused' in the Local column (No cost), row 4 'Question sent' (1 bit) and row 5 'Answer received' (1 bit), all on 12/19/2026." width="820"></p>

<p align="center"><sub>Northwind's Inspector on <code>veil-partner</code> (production install), 2026-12-19. Rows 0 and 1: the two sites swapped signed history fingerprints when they paired. Row 3: a question on an older ticket, still bound to the partner's previous install, refused by Harbor at no cost.</sub></p>

<!-- LEAD: no live screenshot of the slip itself ("Now within 21 working days (was 14)") exists yet; this chapter uses the screenshot of history fingerprints crossing. The film captures will add one. -->

<a href=".github/readme/diagrams/07-witness-log.svg"><img src=".github/readme/diagrams/07-witness-log.svg" alt="A Poseidon Merkle tree of work-event leaves under a signed head, with cards on pinning, RFC 3161 anchoring and what the log cannot show." width="900"></a>

<p align="center"><sub>Diagram 7. The witness log: an append-only Merkle tree of work events, with signed heads that partners pin and a public service can stamp.</sub></p>

**The witness log.** Each site keeps an append-only record of its own work, called the **witness log**. Every Jira issue event (created, moved, re-estimated, linked), every plan snapshot and every closed exchange becomes one **leaf**. A leaf holds a sequence number, a type, ids and hashes, and a 128-bit salt, never field values. Leaves are never updated or deleted.

The leaves form a **Merkle tree** hashed with **Poseidon**, a hash function that is cheap inside zero-knowledge circuits. The tree's top hash, the **root**, changes if any leaf changes. A **signed head** (in the app, a **history fingerprint**) is the log's size, root and time, signed with the site's Ed25519 key. Partners exchange heads when they pair and with each verified date, which is what rows 0 and 1 of the screenshot show.

**Two kinds of proof about the log.**

- An **inclusion proof** shows that one leaf is in the tree under a given head, using only a few hashes. Harbor uses one to check that the plan snapshot behind a date is really in Northwind's history.
- A **consistency proof** shows that an older head's tree is the start of a newer head's tree: the log only grew. Nothing was changed or removed.

**Pinning.** Each partner keeps the newest head it received from the other. This is **pinning**. Every later head must extend the pinned one, shown by a consistency proof. If it does not, the app says "History does not extend the version we hold", and verified dates from that partner pause. This is what stops a supplier from quietly rewriting the plan behind an earlier date.

**Public anchoring.** A site can also ask a public time-stamp service, `freetsa.org`, to stamp a head, using the RFC 3161 standard. It sends one SHA-256 digest of a signed head, a 59-byte request, and nothing else: no head, name, ticket or file content. The signed receipt shows that head existed by that time. This runs on the hourly heartbeat and when an exchange is closed.

**The slip.** A **slip** is a date moving to a higher step. Here is how it is noticed:

1. A Jira trigger turns the new issue and its link into leaves in Northwind's log.
2. The **daily check** (run by the hourly heartbeat, once a day for each date sent) re-reads the plan. If the step has moved, it marks the date "refresh due" on Northwind's side and adds one note to Northwind's own milestone issue. It does not prove or send anything by itself.
3. Northwind's browser proves again. Only a new step, a new proof and a new signed head cross, with a consistency proof from the old head.
4. Harbor's request for a date stays open, so it accepts the newer proof without asking again.

In the guided demo on 2026-12-18, after a blocking "Database migration" task was added and the daily check was started from its demo button, the date read "Now within 21 working days (was 14)".

**More that the log makes possible.**

- **Track record.** For each verified date, Harbor's site compares the date with its own linked ticket: resolved within the date, after it, overdue, still open, or unscored. It is a record of dates against Harbor's own tickets, not a measure of Northwind's honesty.
- **Completion notice.** When Northwind's log records that the milestone was completed, its site can send the completion day, backed by the log entry. It costs 7 bits, because the day falls in a 127-day window. Harbor's track record then uses that day. The log is the supplier's own record.
- **Two hops.** Northwind may depend on its own supplier. It can plan with its sub-supplier's verified step as one task's length and send that proof inside its own. This costs 8 bits instead of 4. It does not show that Northwind's plan used the sub-supplier's date, or who the sub-supplier is.
- **Single-event disclosure.** A site can show a partner one event from its history, with its salt and an inclusion proof, so the partner can check it against the head it holds. The Inspector lists it as "One event shown", at 3 bits.
- **Process and absence proofs.** The **Process record** tab builds a file that opens a stretch of the history in full and shows that a rule held for every event in it, for example that no event of some kind happened. Veil does not send this file anywhere; you hand it to whoever needs it.
- **What-if ladder.** On the supplier's side only, try a change to the plan (a task takes more or fewer days, is removed, or must wait) and see which step the milestone would fall in. Nothing is sent.

**What this does not cover.** The log shows records were not changed afterwards. It cannot show they were accurate: it records what the tracker said. Each partner checks only the heads it received itself, so a dishonest site could show different histories to different partners. Many writers adding leaves at the same moment have not been tested on a site.

| Feature | Status |
| --- | --- |
| Witness log: an append-only Poseidon Merkle log of work events, signed heads, inclusion and consistency proofs | Seen live 2026-12-18, inside the verified-date run; heads exchanged at pairing seen 2026-12-19 |
| Slip on the daily check: when the plan moves, the date is proved again | Seen live 2026-12-18, in the guided demo, with the check started from its demo button |
| Track record of past dates against the customer's own tickets | Seen live 2026-12-17 ("Still open") |
| Single-event disclosure: send one history event, checked in the browser | Seen live 2026-12-18 (one event, `veil-dev` to `veil-partner`, 3 bits) |
| Public anchoring: an RFC 3161 time stamp from `freetsa.org` for one digest of a signed head | Built and tested; no stamp fetched on a site |
| Evidence-backed completion notice | Built and tested |
| Two hops: a sub-supplier's date forwarded inside the supplier's | Built; tested on three fake sites |
| Process and absence proofs over a stretch of the log | Built and tested |
| What-if ladder on the supplier's side (local, nothing sent) | Built and tested |

### 10. Daniel signs it off from one page

The fix ships and the ticket closes. Daniel opens the Inspector for the ticket. It lists every question, answer, refusal and date that crossed, each with its cost. He exports the signed transcript, checks it, and forwards it to his auditor without editing it.

<p align="center"><img src=".github/readme/shots/10-inspector-chain-intact.png" alt="Harbor's Inspector rows 6 to 12 on 12/18/2026: questions received and answers sent at no cost, row 10 'Question refused' in the Local column at no cost, rows 11 and 12 a question received and an answer sent for 1 bit each. Below: 'Export transcript', with 'Show' and 'Check a transcript file', then 'Verified: chain intact (10 entries)' and 'It ends where its signed count and last hash say.'" width="820"></p>

<p align="center"><sub>Harbor's Inspector on <code>veil-dev</code> for ticket SUPP-1, 2026-12-18, and the check of its exported transcript. Row 10 is the email question; rows 11 and 12 are the cookie question and its 1-bit answer.</sub></p>

<a href=".github/readme/diagrams/10-inspector-to-auditor.svg"><img src=".github/readme/diagrams/10-inspector-to-auditor.svg" alt="Inspector rows on both sites, the signed and chained transcript export, the offline verifier, and what an auditor can and cannot conclude." width="900"></a>

<p align="center"><sub>Diagram 10. From the Inspector to the auditor: one page, one signed file, one offline check. The rows in the diagram are an example.</sub></p>

**The Inspector.** The **Inspector** is the first tab of the Veil page. Its promise is in its subtitle: "If it isn't listed here, it didn't cross." Every crossing writes a row, on both sites, from the same records the ledger uses. Each row has a time, a column (**Local** for things that stayed on this site, such as a refusal; **Crossed** for things that went over the line), a cost, and a **Details** drawer. The drawer shows the question exactly as received, how it was checked (label, answer form, cost or the refusing rule) and the answer that crossed. A filter narrows the list to one partner and one ticket key, and shows that ticket's budget.

The rows come in a few kinds: a question received or sent, an answer sent or received, a question refused, a history fingerprint exchanged, one event shown, a verified date sent, a cheaper form asked for, and an exchange closed. Rows written locally when this site refused something it received (a verified date, a completion notice or a closing notice) show a reason code; the sender is told nothing.

**The transcript.** The **transcript** is the ordered list of everything asked and answered for a ticket. Each entry includes the hash of the one before it, so the entries form a chain: removing or changing one breaks every hash after it. The **export** is one JSON file plus a readable page. It states its length and the hash of its last entry, and it is signed with the data owner's site key. "Verified: chain intact (10 entries)" means the page re-checked the chain, and "It ends where its signed count and last hash say" means no entries were cut off the end. The export can carry the RFC 3161 time-stamp receipt.

**Closing an exchange.** **Close this exchange** writes a closing record into each company's history: how many entries the exchange has and the hash of the last one. The partner is sent a **closing notice** and records the same ending in its own history. After that, a copy cut short at the end can be told apart from the whole.

**The open verifier.** The **open verifier** (`verifier/`) is a single HTML page that runs offline and makes no network requests. An auditor opens it in a browser, with no Atlassian account, and drops in a transcript or a verified-date file. It re-checks the chain, the ending, the key, the signature and the closing record. For a date it re-checks the inclusion, the commitment, the step, the circuit and the Groth16 proof itself; it holds the verification keys for both circuits. It can also check a history you hold and read a time-stamp receipt, though it does not verify the time-stamp service's own signature.

**What an auditor can conclude.** What was asked, what was answered, what it cost, what was refused, and that the record was not edited after it was signed. Not that an answer is correct, and not that the recorded tasks were true. An older, unsigned file shows only that its entries chain together.

**Known gaps, seen on 2026-12-19.** On the data owner's side, the drawer shows the question and its answer when a ticket key is set in the filter. With no ticket key, and on the asker's side, it says "The question text for this row is not in the transcript for this ticket." The transcript check worked in the page on 2026-12-18; that a downloaded file arrived on disk was not confirmed.

| Feature | Status |
| --- | --- |
| Inspector on the Veil page, and "What this proves — and what it does not" | Seen live 2026-12-18 and 2026-12-19 |
| Asker-side rows "Question sent" and "Answer received" with their real cost | Seen live 2026-12-19 |
| Signed, chained transcript export, with its check in the page | Seen live 2026-12-18; the downloaded file not yet confirmed |
| Open verifier: one offline HTML page that re-checks a transcript or a verified-date file, Groth16 included | Built; seen in headless Edge over `file://` only |
| Closing an exchange, the closing notice, and the date-file download | Built and tested |
| Refused-on-arrival rows for a verified date, completion notice or closing notice | Built and tested |

### 11. What this proves, and what it does not

Before Daniel forwards the transcript, he opens the last tab, "What this proves". It says, in the app's own words, what Veil ensures and what it does not. These are the lines an auditor will hold Harbor to, so they are kept small and true.

<p align="center"><img src=".github/readme/shots/11-what-this-proves.png" alt="The page 'What this proves — and what it does not': ten numbered statements under 'What Veil ensures', from 'The file is read in your browser and is not uploaded' to 'The agent and any model it uses never receive your file', and eleven under 'What Veil does not ensure', from 'Protection depends on labels' to 'When an outside model is used, ticket text and answers are sent to it.'" width="520"></p>

<p align="center"><sub>The Veil page on <code>veil-dev</code>, 2026-12-18. The list continues with two more items, quoted in full under <a href="#security-model-and-limits">Security model and limits</a>.</sub></p>

<a href=".github/readme/diagrams/11-invariants.svg"><img src=".github/readme/diagrams/11-invariants.svg" alt="Eight cards, invariants I-1 to I-8, each with where it is enforced in the code and which test checks it." width="900"></a>

<p align="center"><sub>Diagram 11. The eight rules Veil rests on, where each is enforced, and the test that fails if it breaks.</sub></p>

**The page.** Every line on it lives in one file, `static/shared/copy.ts`, and is reviewed against the design. A test fails if user-facing text uses any word from a list of banned overclaims, such as a promise of delivery or of no leakage at all.

**The eight invariants.** Behind the page are eight rules, called invariants. Breaking any one of them would make Veil's central claim false, so each has a place in the code that enforces it and a test that fails if it breaks:

| # | Rule | Enforced by | Checked by |
| --- | --- | --- | --- |
| I-1 | No file content, raw record or free-text value leaves the browser | Parsers and evaluator run only in a browser worker; no resolver takes file content; no browser egress | Contract tests `resolver.requests`, `core.purity`; acceptance test AT-07 |
| I-2 | The gate never receives data; decisions and charges depend only on the probe and the schema | `decide(probe, schema, account)` has no records; charged before evaluation, never refunded | Contract tests `decide.signature`, `noninterference` |
| I-3 | Every crossing writes a ledger entry and appears in the Inspector | One writer per crossing in the resolvers and the outbox; the Inspector reads the same records | Contract test `order`; acceptance test AT-15 |
| I-4 | Every answer matches its declared form | A shape check in the browser engine, and again before anything is sent | Contract test `cost.matches.outputs`; evaluator shape tests |
| I-5 | The witness log is append-only | No update or delete in the log code; write-if-absent keys; signed heads; consistency proofs | Acceptance tests AT-01, AT-02 |
| I-6 | No model ever receives file content | Provider input type `GatedHistory`; `src/` cannot import the evaluator or parsers | Contract test `model.input` |
| I-7 | The app never claims more than the stated guarantees | Every user-facing string in `copy.ts`; banned overclaim words fail a test | `test/ui/copy.test.ts` |
| I-8 | Model provider keys exist only in the backend | Forge encrypted variables; lint bans key names in browser code; a guard script | Lint rule; `scripts/check-guards` |

The protected contract tests live in `test/contracts/`. The pre-commit guard blocks deleting them.

The full lists, word for word from the app, with what enforces each statement, the residual risks and the install-screen permissions, are under [Security model and limits](#security-model-and-limits).

### 12. How it is built

Behind the story is one rule about code: the rules that matter live in one place, with no access to anything outside. The browser, the Forge backend, the offline verifier and the tests all run that same code.

<!-- LEAD: no screenshot here on purpose. This chapter is about code structure, which has no screen; the diagram carries it. -->

<a href=".github/readme/diagrams/12-package-layering.svg"><img src=".github/readme/diagrams/12-package-layering.svg" alt="static, src, verifier and test depend on packages/parsers, packages/crypto and packages/core. A crossed red arrow shows src never imports the parsers or the evaluator." width="900"></a>

<p align="center"><sub>Diagram 12. Package layering: a pure core under four consumers, and the wall that keeps the backend away from the file.</sub></p>

**The core.** `packages/core` is pure TypeScript with zero I/O: no network, no console, no process, no clock and no `Math.random`. It holds the probe language (lexer, parser, type checker, cost, evaluator), the gate (decide, release ticks, presets), the ledger, the log (tree, proofs, heads), the schedule (plan, ladder, proof witness), the envelope codec and acceptance order, the transcript, the agent's planner and packs, the anchor records and the schemas. Because it touches nothing outside, the same code runs unchanged in the browser, in Forge functions, in the open verifier and in tests. A lint rule and the contract test `core.purity` keep it that way.

**Around it.**

- `packages/crypto` wraps approved libraries: Poseidon, Ed25519, X25519, ChaCha20-Poly1305 and SHA-256.
- `packages/parsers` holds the HAR, line-log, desk-export, Jira and Confluence parsers. They run in the browser only.
- `static/` holds the three browser screens, the engine worker and the prover worker.
- `src/` holds the Forge backend: resolvers, triggers, the web trigger, agent actions, providers and storage adapters.
- `verifier/` holds the open verifier.
- `test/` holds every test.

**The wall.** Code under `src/` never imports the parsers or the evaluator. A lint rule fails the check if it tries. So the backend cannot read a file even by mistake. Platform calls go through adapters in `src/store` and `src/agent/providers`, so a change in Forge touches one file.

### 13. How it is tested

A claim like "an answer marked no cost cannot be affected by Secret values" is only as good as the test that would catch it breaking. Veil's tests are stacked from cheap checks on every commit up to the few runs seen on real sites.

<!-- LEAD: no screenshot here on purpose. This chapter is about the test suite, which has no screen; the diagram carries it. -->

<a href=".github/readme/diagrams/14-assurance.svg"><img src=".github/readme/diagrams/14-assurance.svg" alt="A stack from guards on every commit, through unit and property tests, protected contract tests, circuit soundness tests and acceptance tests, to the runs seen live; beside it, noninterference in plain words and what testing does not cover." width="900"></a>

<p align="center"><sub>Diagram 14. Assurance, from guards on every commit to the runs seen live, and what testing does not cover.</sub></p>

**The layers, from the bottom.**

- **Guards on every commit.** Lint rules that wall off the backend and keep the core pure, a pre-commit guard script that blocks secrets, skipped tests and deleted contract tests, and size budgets for the browser bundles.
- **Unit and property tests.** Vitest and fast-check across the core, crypto, parsers, backend, UI and verifier. On commit `52c79f8` (2026-12-18, the project lead's run), `npm run check` passed 270 test files and 3,707 tests in all.
- **Contract tests (protected).** Eleven files that pin the rules: the grammar is closed, the release rule, cost matches the number of outputs, the ledger does not depend on data, `decide` never sees data, noninterference (two files), the order of charging and evaluation, core purity, model input, and the list of resolvers.
- **Circuit soundness tests.** For every group of constraints in the circuits, a negative test that a witness breaking it is rejected, plus real proofs checked through the backend's own verifier. On `5deeeca` (2026-12-18), `npm run test:circuits` passed 8 files and 84 tests. No circuit has changed since.
- **Acceptance tests AT-01 to AT-16.** Whole flows on two fake sites.
- **Seen live.** The runs listed under [What has been seen on a live site](#what-has-been-seen-on-a-live-site).

**Noninterference, in plain words.** fast-check generates pairs of files that differ only in their Secret and Sealed fields. Every free answer must be the same on both. Ledger tests check that charges and refusals never depend on the file. One real bug, a label skipped inside `after()`, was caught this way.

**What testing does not cover.** There has been no independent security review. There is no production trusted setup. No verified date has yet crossed between the two real sites. Tests cannot rule out bugs in the circuits.

| Feature | Status |
| --- | --- |
| Guided demo with a loopback "Demo supplier (this site)" | Seen live 2026-12-18 on `veil-dev`, start to finish; scene 1 seen 2026-12-19 on a clean production install |
| Acceptance tests AT-01 to AT-16 on fake two-site stores | Built and tested |

---

## What has been seen on a live site

Only what was seen, with the date. Two real sites: `veil-dev` (Harbor, the customer, who owns the data) and `veil-partner` (Northwind, the vendor).

**2026-12-19 (a re-test that ran from 23:22 IST on 2026-12-18 to 00:44 IST)**

- **A clean install from the share link.** The development install on `veil-partner` was removed and Veil was installed again from the production share link: Get app, choose the site, Install. Confluence installed at once. Jira failed on the first attempt ("Installation failed. Try again or contact app owner") and installed on the retry two minutes later.
- **The guided demo on that clean install.** "58 records. 160 Secret values and 76 Sealed values detected. The file has not left your browser." The agent reached "Likely cause: The old session cookie is still sent after a refresh … Based on 3 answers. 0 bits of budget used." about a minute after the first press. The answers were "Exactly 0", "5 or more" and "Exactly 0".
- **Production paired with development.** `veil-partner` (production) invited and `veil-dev` (development) joined. The fingerprints matched on both sites, and both sides confirmed.
- **A 1-bit question across the two installs.** On a new ticket, SUPP-2, the cookie question was answered "No" for 1 bit in about 11 seconds. Northwind's meters read "This ticket 1 of 16 used" and "This partner 1 of 64 used".
- **Fixes seen working.** The asker's Inspector now reads "Question sent" and "Answer received" with the real cost. The refusal drawer shows "No cost" and its rule. The portal panel's file picker sits inside the drop box. The Inspector's ticket filter narrows the list. The portal keeps its list of past answers. The portal identified its request on three reloads in a row.
- **Timing.** Five timed runs with the customer's tab visible took 16.4, 66.0, 17.4, 17.0 and 17.0 seconds from Send to answer: a median of about 17 seconds, just above the 5 to 16 second target.
- **Open issues found.**
  - The Inspector drawer cannot find the question text with no ticket key set, and never on the asker's side.
  - A wake-up less than 10 seconds after the customer page's last check is ignored, which caused the 66-second run.
  - The asker's panel shows a question the customer refused (because the ticket belonged to the partner's old install) as "Withheld … Its cost still counts", while the asker's own Inspector correctly shows "Question refused · No cost".
  - After a partner reinstalls, its old tickets stay bound to its old identity, with no way in the app to rebind them.
  - The customer must press "Allow questions under this policy" again in each session.

**2026-12-18**

- **The file stayed home.** On a new Jira Service Management space on `veil-dev`, a customer request loaded the sample trace in the portal panel: "58 records. 160 Secret values and 76 Sealed values detected. The file has not left your browser." After loading, the only network calls were Forge calls. A scan of three request bodies, made while loading the file and saving the policy, found none of the file's marker values; the answer traffic was not scanned.
- **Questions crossed between the two sites.** Northwind's agent on `veil-partner` asked Harbor on `veil-dev` and reached a diagnosis after 3 free answers. A question about an email address was refused. A question about a Secret cookie was answered "No" for 1 bit.
- **The Inspector** listed the crossings on both sites, and the transcript check read "Verified: chain intact (10 entries)".
- **The guided demo** ran on `veil-dev` from start to finish and ended at 9 of 16 bits used.
- **Verified dates with the staffed circuit,** in the guided demo, where one site plays both companies: "Within 14 working days — verified". After a blocking task was added and the daily check run: "Now within 21 working days (was 14)". Building the proof took 21.9 seconds cold and 11.1 seconds warm.
- **One history event** was sent from `veil-dev` to `veil-partner` ("One event shown", 3 bits).

**2026-12-17**

- Pairing between `veil-dev` and `veil-partner` with a one-time code.
- Policy presets with a dry run, and a track-record read ("Still open").
- A verified date of 10 working days with the earlier parallel circuit, over the loopback link, noted on the request as a Jira comment.

**Not yet seen live:** Rovo chat (not available on the site when tried), the MCP tools through Atlassian's endpoint, Teamwork Graph objects, a call to a model provider from the app, a budget run to its limit, a verified date between the two real sites, a cheaper-form request between two sites, a real support-desk export, the Agent Gate against a real search, a time stamp fetched from a site, and every feature in the chapters whose status does not say "Seen live".

---

## Security model and limits

### What Veil ensures

These are the app's own statements, word for word from [`static/shared/copy.ts`](static/shared/copy.ts) (`gs.*`). Each is backed by a test that fails if it breaks.

| Statement | Enforced by |
| --- | --- |
| The file is read in your browser and is not uploaded. | `static/shared/engine.ts`; contract test `resolver.requests` |
| Only answers to questions that pass the gate leave, and each has a fixed form: yes/no, a range, or a pick from an approved list. | `packages/core/src/gate/decide.ts`; contract tests `release.rule`, `grammar.closed` |
| An answer marked "no cost" cannot be affected by Secret or Sealed values. | `packages/core/src/probe/typer.ts`; contract tests `noninterference`, `noninterference.start` |
| Answers about Secret values are limited by your budget. With a budget of B, the chance of guessing a Secret value rises by at most a factor of 2^B. | `packages/core/src/probe/cost.ts`, `packages/core/src/ledger/`; contract tests `cost.matches.outputs`, `ledger.data.independent` |
| Sealed values are never used in any answer. | Release rule; contract test `release.rule` |
| Whether a question is allowed, and what it costs, is decided from the question alone, before your file is looked at. | `decide` takes the probe, schema and account, never data; contract tests `decide.signature`, `order` |
| Everything that crossed is listed in the Inspector. | One writer per crossing in the resolvers and the outbox; acceptance test AT-15 |
| A partner who has received a fingerprint of your history can detect any later change to it. | `packages/core/src/log/`; acceptance tests AT-01, AT-02 |
| A verified date means a workable plan exists, within that many working days, in the tasks the supplier recorded. | `circuits/schedule_bound.circom` and `circuits/schedule_bound_staffed.circom`; `npm run test:circuits` |
| The agent and any model it uses never receive your file. | Provider input type `GatedHistory`; contract test `model.input`; lint wall on `src/` |

For a random 128-bit token and the default 16-bit budget, the chance of guessing it stays at or below 2^-112.

### What Veil does not ensure

Also word for word from the app (`gs.limit.*`):

- Protection depends on labels. Anything marked Public can be revealed. Automatic detection can miss things.
- Short or guessable values are protected only when Sealed.
- Budgets apply per partner and per ticket.
- The transcript shows what was asked and answered. It does not prove an answer is correct.
- History shows records were not changed afterwards. It cannot show they were accurate.
- Each partner checks only against the history fingerprints they themselves received.
- A verified date is not a delivery guarantee. Estimates can be wrong, and the plan covers the tasks that were recorded.
- In this version, the plan behind a verified date uses the recorded assignees: every task starts after its blockers, and no assigned person works on two tasks at once. It does not show that the assignees are right, that unassigned tasks can run alongside other work, or that anyone will work to the plan. A date from a site on an earlier version of Veil assumes tasks can run in parallel.
- The proof system in this build uses a development setup and is not production-secure.
- Veil has not been independently security-reviewed.
- When an outside model is used, ticket text and answers are sent to it.
- A question that is declined or fails is shown as "withheld", and its cost still counts.
- Answers leave at fixed release times. Which release time an answer used is visible.

### Residual risks and assumptions

From `docs/threat-model.md` §10 and §11. The ones that matter most:

| Risk | What it means |
| --- | --- |
| Labels can be wrong (R1, R2) | A field marked Public is shared freely. Short secrets are protected only when Sealed. |
| Pooling (R3) | Two counterparties can pool what they learn; one counterparty can spread questions across tickets on the same file. |
| Honest computation (R4) | Answers are not proven to be computed honestly. |
| Development setup (R7) | Whoever ran the development setup could forge proofs. |
| Incomplete plans and wrong estimates (R8, R9) | A supplier could commit to an incomplete plan, and estimates may be wrong. |
| Timing (R10) | Coarse timing and failure events are observable. |
| Pasted secrets (R11) | Ticket text sent to an outside model may contain secrets a person pasted. |
| Keys (R12) | Site keys are held in Forge's secret store, without hardware protection. |
| Circuit bugs (R14) | Tests cannot rule them out. |
| Teamwork Graph visibility (R18) | A graph object is readable by every workspace user, including those who cannot open the issue. |
| Outside AI clients (R19) | Connecting one to the MCP tools hands it the answers and dates the site already holds. |

Assumptions: Ed25519, X25519 with HKDF and ChaCha20-Poly1305, Poseidon and Groth16 (with an honest setup) are sound; Forge isolates sites and apps and protects its secret store; the browser's frame isolation holds; the data owner's device is not compromised.

### What the install screen shows

Read from [`manifest.yml`](manifest.yml).

**Scopes (seven):**

- `read:jira-work`: issue summaries, estimates and links for the plan, and the signed-in person's permissions.
- `write:jira-work`: one comment per verified date, and one note on the supplier's own issue when its plan moves. Nothing else is written to Jira.
- `storage:app`: Forge storage and the secret store, for the ledger, the history log, partners and the site's keys.
- `read:page:confluence`: Confluence pages read as the signed-in person, in the browser, for the Agent Gate. Nothing is written to Confluence.
- `write:object:jira`, `read:object:jira`, `delete:object:jira`: the Teamwork Graph connector. The app writes one object per verified date, only after an organisation administrator connects it, reads nothing from the graph and deletes nothing.

**Backend egress (six entries):**

| Address | Why | What is sent |
| --- | --- | --- |
| `*.webtrigger.atlassian.app` | Partner sites | Signed, sealed envelopes |
| `api.anthropic.com`, `api.tokenfactory.nebius.com`, `api.meta.ai` | Optional model providers, only if a site owner sets a key | Ticket text, a probe pack and typed answers; never file content |
| `freetsa.org` | RFC 3161 time stamps, on the hourly heartbeat and when an exchange is closed | One SHA-256 digest of a signed log head (a 59-byte request). No head, partner, ticket, name or file content |
| `'*'` | Domain-bound identity | One GET of `https://<domain>/.well-known/veil-identity.json` for a domain an administrator types; no body, cookie or token |

**Because of the `'*'` entry, the install screen says the app can "Share data with unlimited locations outside of Atlassian."** No client-side egress is declared. The proving files ship inside the app's `veil` resource; there is no outside static host.

**Content policy:** scripts `unsafe-eval` and `blob:` (the proving engine is WebAssembly in a worker); styles `unsafe-inline` (Atlaskit components inject inline styles).

---

## Live deployment

| | |
| --- | --- |
| Forge app | `ari:cloud:ecosystem::app/cbd58da0-36f7-4464-80e6-728b8b903873`, runtime `nodejs22.x` |
| Install link | [Install Veil on your Atlassian site](https://developer.atlassian.com/console/install/cbd58da0-36f7-4464-80e6-728b8b903873?signature=AYABeJJRVelejkubSEE0Xo6Sro4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBO%2BvPDQTUBEuTE5DGQZ3juwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDB8eeW5mied4lt81nwIBEIA7hgMUuPyeJxTyG6Vm5UiRdMxNGuTyD3o8hN7mq4WCKiloWhbvsL3RPFJUxTY8weBI3FLZe5FdUWltIQ8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHdfU3pUc0Bfsh3V8FiEl04AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMTJ5YG3rAqTTxOs5QAgEQgDv7IPpUZZ3eeKOWjjOP3uIZj%2FwkSe%2Bs4sdHxI9%2Bxf8FODWB%2BgUsksUEQnOBTBfpShrJVZCjFNMS2WrtpQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAc1yNr60Mi2byGtRSduDpgoAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy6SRD2J79Knij855MCARCAO1jNxt%2BzXOtQEM%2F1V5sMC2MX%2F1KE1ucfmocy4BMxN9gOsoZVETJn94HIRCF%2BMQOMzq%2FieJot%2BV4kvaD4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAELsHwRY7aXGaTwDs%2B0Nz4P%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKjrEjDJK3hrdKmzmv%2FRM3W315mz5NFNygR2JS%2FgdOOSEBYfwrGT50PGzHO3%2BJbZGtOVRRIx0vM1r5Eb9daV3Py6wA%3D&product=jira&product=confluence) (production; Jira and Confluence) |
| Production environment | Version 2.2.0. Installed from the share link on `veil-partner` on 2026-12-19. |
| Development environment | Version 4.2.0. Installed on `veil-dev` (Jira and Confluence). |
| [veil-dev.atlassian.net](https://veil-dev.atlassian.net) | Harbor's side, the data owner: Jira Service Management requests and Confluence. Private; needs an invitation. |
| [veil-partner.atlassian.net](https://veil-partner.atlassian.net) | Northwind's side, the counterparty, paired with `veil-dev`. Private; needs an invitation. |
| Rovo agent | Declared in the manifest with two actions (`veil-next-probe`, `veil-ask-probe`) and a `rovo:mcp` module with four tools. Not seen in Rovo chat, which was not available on the site. |
| Marketplace licensing | Code built, gating off (`LICENCE_GATING_ENABLED = false`). `app.licensing.enabled` is left out of the manifest so the install link works. |

## Tech stack

| Layer | Technology | Where |
| --- | --- | --- |
| Platform | Atlassian Forge, runtime `nodejs22.x`; Custom UI; Forge storage (KVS) and secret store; web triggers; scheduled and issue triggers | `manifest.yml`, `src/` |
| Atlassian modules | `jira:issuePanel`, `jiraServiceManagement:portalRequestDetailPanel`, `jira:globalPage`, `rovo:agent` with actions, `rovo:mcp`, `graph:connector` | `manifest.yml` |
| Language | TypeScript 6, strict; no `any` in `packages/core` | everywhere |
| UI | React 19, Atlassian Design System components (`@atlaskit/button`, `@atlaskit/lozenge`), Vite 8 | `static/` |
| Core logic | Pure TypeScript with no I/O: probe language, gate, ledger, log, schedule, envelope, transcript, planner, anchor records | `packages/core/` |
| Cryptography | `@noble/curves` (Ed25519, X25519), `@noble/ciphers` (ChaCha20-Poly1305), `@noble/hashes` (SHA-256, HKDF), `poseidon-lite` | `packages/crypto/` |
| Zero-knowledge | Circom 2.2.3, circomlib 2.0.5, Groth16 with snarkjs 0.8.0; proving in a browser worker, verifying in a Forge function | `circuits/`, `static/shared/prover.worker.ts`, `src/store/groth16.ts` |
| Parsers | HAR, line logs, Zendesk, Freshdesk, ServiceNow, Jira issues, Confluence pages; browser only | `packages/parsers/` |
| Models (optional) | Claude API, Nebius Token Factory and Meta model API (OpenAI-compatible); daily spend caps $2, $2 and $1 | `src/agent/providers/` |
| Tests | Vitest 5, fast-check 5, circom_tester; ESLint 10 with import walls; a pre-commit guard script | `test/`, `eslint.config.js`, `scripts/` |

## Repository layout

| Path | What is in it |
| --- | --- |
| `manifest.yml` | The Forge manifest: modules, scopes, egress, content policy |
| `packages/core/` | Pure TypeScript, no I/O: probe language, gate, ledger, log, schedule, envelopes, transcript, planner |
| `packages/crypto/` | Poseidon, Ed25519, X25519 and AEAD wrappers over approved libraries |
| `packages/parsers/` | HAR, line-log, desk-export, Jira and Confluence parsers (browser only) |
| `circuits/` | The Circom schedule-bound circuits (parallel and staffed); `circuits/build/` holds the committed verification keys |
| `src/` | Forge backend: resolvers, web trigger, triggers, storage adapters, model providers, Rovo actions |
| `static/panel/`, `static/portal/`, `static/veil/` | The three Custom UI bundles: vendor panel, customer panel, Veil page |
| `static/shared/` | Shared UI code, the browser engine and prover, and `copy.ts` (every user-facing string) |
| `verifier/` | The open verifier: one offline HTML page that re-checks transcripts and verified-date files |
| `packs/` | Probe packs (JSON) the agent plans over: demo, Zendesk, Freshdesk, ServiceNow |
| `demo/` | The generated sample trace, the sample ticket and the sample supplier plans |
| `film/` | The film's plan, narration script, storyboard and Remotion project |
| `scripts/` | Circuit build, prover staging, verifier packing, demo seed, ceremony tooling, guard script, hook installer |
| `test/` | Vitest and fast-check tests; `test/contracts/` holds the protected tests, `test/acceptance/` the acceptance flows, `test/circuits/` the circuit tests |
| `spikes/` | Measurements that answered the platform questions (proof times, frame limits, web triggers) |
| `docs/` | Design, technical design, decisions, bugs, threat model, demo script, submission draft |
| `CHECKLIST.md` | The feature checklist with status and evidence |
| `CLAUDE.md` | Rules for the AI sessions that helped build this repository |
| `LICENSE`, `THIRD_PARTY_NOTICES.txt` | MIT licence for Veil's own code; licences of everything it ships |

Start with `docs/mental-model.md` (plain English), then `docs/design-doc.md`.

## Run it locally

You need Node 20 or later for the tests (the Forge CLI 16 needs Node 24.22.1 or later).

```sh
npm ci
npm run check            # types, lint, unit, property, contract and acceptance tests
```

On commit `52c79f8` (2026-12-18, the project lead's run) `npm run check` passed: 270 test files, 3,707 tests. On `5deeeca` (same day) `npm run test:circuits` passed: 8 files, 84 tests; no circuit has changed since.

```sh
npm run test:circuits    # circuit soundness tests
```

The circuit tests check that every constraint group rejects a witness that violates it, and that a real proof verifies through the backend's path. They need two files that are not in the repository: the `circom` 2.2.3 binary in `circuits/bin/` (or set `CIRCOM_BIN`) and the powers-of-tau file `circuits/ptau/powersOfTau28_hez_final_17.ptau`. Some also need `npm run build:circuits` first (about 2 minutes). They were not re-run for this README.

```sh
npm run stage:prover     # copy the proving files into the veil resource
npm run build:ui         # the open verifier and the three Custom UI bundles
forge deploy             # needs your own Forge app id and login
forge install            # put the app on a Jira site
```

The proving files ship inside the app, so `stage:prover` comes before `build:ui`. Other scripts: `npm run guards` (the pre-commit guard script) and `npm run hooks:install` (installs it as a git hook, once per clone).

## Glossary

Each term links to the chapter where it is explained.

| Term | Meaning |
| --- | --- |
| Agent | The diagnostic agent on the asking side: a planner, a probe pack and, optionally, a model that suggests. It never receives the file. [Ch. 7](#7-an-agent-that-never-reads-the-file) |
| Agent Gate | Typed questions about your own Jira issues or Confluence pages, read in your browser, through the same gate and budget. [Ch. 7](#7-an-agent-that-never-reads-the-file) |
| Anchoring | Asking a public time-stamp service (`freetsa.org`, RFC 3161) to stamp a digest of a signed head, so anyone can see the head existed by that time. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Answer | The value that crosses for a released question: yes or no, a range, or a pick from an approved list. Never data from the file. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Bit | The unit of the budget: the information in one yes-or-no answer. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Budget | The most bits about Secret values that may be released to one partner: 16 per ticket by default (at most 64), 64 per partner. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Bucket | One of at most 8 ranges a count is placed into. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Ceremony | A multi-party setup for the proof keys, where only one participant needs to be honest. Tooling built; no production key yet. [Ch. 8](#8-harbor-asks-for-a-date) |
| Circuit | The rules of a provable statement, written in Circom. Veil's staffed circuit proves a feasible plan finishes within a step. [Ch. 8](#8-harbor-asks-for-a-date) |
| Closing an exchange | Writing a closing record (entry count and last hash) into both companies' histories, so a copy cut short can be told from the whole. The partner gets a closing notice. [Ch. 10](#10-daniel-signs-it-off-from-one-page) |
| Commitment | A Poseidon hash of the plan and a salt that fixes the plan without showing it. [Ch. 8](#8-harbor-asks-for-a-date) |
| Completion notice | The supplier's completion day for a milestone, backed by its log, sent for 7 bits. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Consistency proof | A proof that an older head's log is the start of a newer one: the log only grew. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Cost | The bits a question is charged: `ceil(log2(possible answers))`, fixed by its form before evaluation. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Counterparty | The side that asks questions or checks dates, such as the vendor. [Ch. 1](#1-both-companies-install-veil) |
| Crossing | Anything that passes from one site to another. Every crossing has a row in both Inspectors. [Prologue](#prologue-can-you-attach-your-logs) |
| Data owner | The side whose data it is, such as the customer with the log, or the supplier with the plan. [Ch. 1](#1-both-companies-install-veil) |
| Declassifier | One of the three forms through which a Secret may say anything: `exists`, `same`, bucketed `count`. [Ch. 5](#5-the-gate-decides-from-the-words-alone) |
| Desk exports | Ticket exports from Zendesk, Freshdesk and ServiceNow, read in the browser under their own schemas. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Detector | A rule that may raise a value's label while parsing, never lower it. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Development setup | The proof keys made by the project alone. Not production-secure: whoever ran it could forge proofs. [Ch. 8](#8-harbor-asks-for-a-date) |
| Dictionary | A fixed list of values the owner approved, from which an answer may be a pick. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Domain-bound identity | A signed file at `/.well-known/veil-identity.json` that lets a partner check you by your domain. [Ch. 2](#2-harbor-and-northwind-pair-once) |
| Dry run | Sample questions run through the real gate under a draft policy, with no file and nothing stored. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Engine | The browser worker that parses, labels and evaluates. The file stays there. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Envelope | One message between two sites: typed, signed with Ed25519, sealed with X25519 and ChaCha20-Poly1305, and checked in a fixed order. [Ch. 2](#2-harbor-and-northwind-pair-once) |
| Fingerprint | Short hex strings people compare when pairing, to make sure no key was swapped. [Ch. 2](#2-harbor-and-northwind-pair-once) |
| Gate | The type checker and release rule that decide, from a question's text and the schema alone, whether it may be answered and what it costs. [Ch. 5](#5-the-gate-decides-from-the-words-alone) |
| Groth16 | The zero-knowledge proof system Veil uses, run by snarkjs. [Ch. 8](#8-harbor-asks-for-a-date) |
| Guided demo | A tab that plays both companies on one site over a loopback link. [Try it live](#quick-start) |
| Heartbeat | The hourly trigger that runs the daily date check, the outbox and the time stamps. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| History fingerprint | The app's name for a signed head. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Implicit flow | Information reaching an answer through a filter, not the returned value. A count filtered on a Secret is Secret. [Ch. 5](#5-the-gate-decides-from-the-words-alone) |
| Inclusion proof | A few hashes that show one entry is in the log under a given head. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Inspector | The page that lists everything that crossed, on both sites. "If it isn't listed here, it didn't cross." [Ch. 10](#10-daniel-signs-it-off-from-one-page) |
| Label | Public, Secret or Sealed, given to every field. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Ladder | The fixed steps a verified date can take: 3, 5, 7, 10, 14, 21, 28, 42 or 56 working days. [Ch. 8](#8-harbor-asks-for-a-date) |
| Least-disclosure request | The data owner asking the asker to send a cheaper form of a question. Costs 0 bits. [Ch. 5](#5-the-gate-decides-from-the-words-alone) |
| Ledger | The record of every release and refusal for one partner and ticket, with the bits spent. Charged before evaluation, never refunded. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Licensing | Marketplace licence checks: built, switched off for this build. [Live deployment](#live-deployment) |
| MCP tools | Four typed tools for outside AI clients through Atlassian's MCP endpoint: check, send, answers, dates. [Ch. 7](#7-an-agent-that-never-reads-the-file) |
| Milestone | The Jira issue a verified date is about. [Ch. 8](#8-harbor-asks-for-a-date) |
| Open verifier | One offline HTML page that re-checks a transcript or a verified-date file, Groth16 included. [Ch. 10](#10-daniel-signs-it-off-from-one-page) |
| Outbox | The sender's queue: one envelope at a time per partner, retried for up to 24 hours. [Ch. 2](#2-harbor-and-northwind-pair-once) |
| Pairing | Connecting two sites once, with a one-time 12-character code and matching fingerprints. [Ch. 2](#2-harbor-and-northwind-pair-once) |
| Policy | Per ticket: the kind of file, label changes and the budget. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Policy presets | Strict, Standard and Wide budget: starting points that fill the policy form. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Probe | One typed question in the probe language. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Probe language | Veil's closed question language: filter, compare, and return only a fixed answer form. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Probe pack | A JSON file of causes and the questions that tell them apart, for one kind of file. [Ch. 7](#7-an-agent-that-never-reads-the-file) |
| Process and absence proofs | A file that opens a stretch of history and shows a rule held for every event in it. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Provider | An optional model service (Claude API, Nebius Token Factory, Meta model API) that only suggests questions. [Ch. 7](#7-an-agent-that-never-reads-the-file) |
| Public | A label for structure the owner is willing to show. Answers about it are free. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Refusal | The gate's decision not to answer, naming its rule. Costs nothing and says nothing about the file. [Ch. 5](#5-the-gate-decides-from-the-words-alone) |
| Refused-on-arrival row | A local Inspector row for a date, completion notice or closing notice this site refused, with a reason code. The sender is told nothing. [Ch. 10](#10-daniel-signs-it-off-from-one-page) |
| Release tick | The fixed 2-second moments at which answers leave, at most 4 per tick. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Rovo agent | Veil's agent in Atlassian's Rovo chat, with two actions. Built, not yet seen. [Ch. 7](#7-an-agent-that-never-reads-the-file) |
| Schema | A versioned description of a kind of file: its fields, their types and default labels, such as `har/1`. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Sealed | A label for personal or guessable values and unknown fields. Never used in any answer. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Secret | A label for high-entropy values such as tokens and cookies. Released only through a declassifier, for a cost. [Ch. 3](#3-daniel-opens-the-file-and-it-stays-in-his-browser) |
| Signed head | A log's size, root hash and time, signed by its site. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Single-event disclosure | Showing a partner one history event with its proof, for 3 bits. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Slip | A verified date moving to a higher step because the plan changed. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Staffed circuit | The default circuit: blockers first, and no assigned person on two tasks at once. [Ch. 8](#8-harbor-asks-for-a-date) |
| Synthetic twin | A made-up file built from the schema, to try a question on for free. Nothing is sent or recorded. [Ch. 6](#6-every-secret-answer-has-a-price) |
| Teamwork Graph object | One object per verified date written into Atlassian's Teamwork Graph, after an administrator connects. Readable by the whole workspace. [Ch. 8](#8-harbor-asks-for-a-date) |
| Track record | Past verified dates compared with the customer's own tickets. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Transcript | The chained, signed list of everything asked and answered for a ticket. [Ch. 10](#10-daniel-signs-it-off-from-one-page) |
| Two hops | A sub-supplier's verified date carried inside the supplier's, for 8 bits. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Verified date | A step on the ladder with a zero-knowledge proof that a feasible plan reaches the milestone within it. Not a delivery guarantee. [Ch. 8](#8-harbor-asks-for-a-date) |
| What-if ladder | A local tool for the supplier to see how a plan change would move the step. Nothing is sent. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Withheld | A released question whose answer did not leave. Its cost still counts. [Ch. 4](#4-northwinds-agent-asks-small-typed-questions) |
| Witness log | A site's append-only Merkle log of work events. [Ch. 9](#9-the-history-behind-the-date-and-the-slip) |
| Zero-knowledge proof | Data that convinces a checker a statement is true without showing its inputs. [Ch. 8](#8-harbor-asks-for-a-date) |

## Privacy

This policy covers the Veil Forge app. It was last updated on 2026-12-18.

**What Veil stores.** Everything Veil stores is kept in Atlassian Forge storage on the site where the app is installed. That includes:
- the questions (probes) sent and received;
- the typed, bounded answers;
- the per-partner bit ledger;
- the Inspector's list of crossings;
- the append-only witness log, with its signed heads and time-stamp receipts;
- the keys and settings for paired partner sites.

Log entries record who acted as a salted hash of the person's Atlassian account ID, never as the account ID itself. For staffing-aware schedule proofs, Veil reads the assignee account IDs of Jira issues to build the committed plan. Veil treats these hashes and IDs as personal data.

**What never leaves your browser.** Files you open in Veil (logs, traces, ticket exports) are parsed in your browser. Their contents, parsed records and proof witnesses are never uploaded, stored by Veil, or sent to any model.

**What is sent off your site, and to whom.**
- **Your paired partner's Atlassian site.** Veil sends question texts, bounded answers, schedule proofs, signed log heads and notices. Messages are signed and encrypted, and each one is listed in the Inspector on both sites.
- **freetsa.org.** Veil sends a SHA-256 digest of a signed log head to get a public time stamp. Nothing else is sent.
- **An AI model provider, only if your administrator sets a provider key.** The providers are Anthropic, Nebius and Meta. Veil sends the question pack, the typed answers already released and the ticket text. It never sends file contents.
- **A partner's domain, only if an administrator enters it.** Veil makes one read of that domain's `/.well-known/veil-identity.json`.

**What Veil does not do.** Veil does not use analytics, tracking or advertising, and it does not sell or share data with anyone else.

**Retention.** Data stays in Forge storage on your site until the app is uninstalled. The witness log is append-only by design.

## Support

Open an issue in this repository: https://github.com/vishavmehra/veil-codegeist/issues

## Licence and third-party notices

Veil's own code is released under the [MIT licence](LICENSE). Copyright (c) 2026 Vishav Mehra.

**The distributed app is not MIT as a whole.** The app bundle and the circuits include GPL-3.0 components:

- **snarkjs 0.8.0 (GPL-3.0)** is bundled into the prover worker (`static/shared/prover.worker.ts`), the backend verifier (`src/store/groth16.ts`) and the open verifier page. Its own dependencies `@iden3/bigarray`, `@iden3/binfileutils`, `fastfile`, `ffjavascript`, `r1csfile`, `wasmbuilder` and `wasmcurves` are GPL-3.0 too.
- **circomlib 2.0.5 (GPL-3.0)**: its bitify, comparators and Poseidon templates are compiled into the circuit WebAssembly and proving key that ship in the `veil` resource.
- **circom 2.2.3 (GPL-3.0)** is a build tool only and is not distributed.

Anyone who redistributes the built app must meet the GPL-3.0 terms for those parts.

Direct runtime dependencies:

| Package | Version | Licence |
| --- | --- | --- |
| `@atlaskit/button` | 25.8.6 | Apache-2.0 |
| `@atlaskit/lozenge` | 17.0.15 | Apache-2.0 |
| `@forge/api` | 8.6.1 | Atlassian Developer Terms (`SEE LICENSE IN LICENSE.txt`) |
| `@forge/bridge` | 7.5.1 | Atlassian Developer Terms (`SEE LICENSE IN LICENSE.txt`) |
| `@forge/kvs` | 2.1.5 | Atlassian Developer Terms (`SEE LICENSE IN LICENSE.txt`) |
| `@forge/resolver` | 2.0.2 | Atlassian Developer Terms (`SEE LICENSE IN LICENSE.txt`) |
| `@forge/teamwork-graph` | 5.5.0 | `UNLICENSED` in its package.json; its LICENSE.txt is the Atlassian Developer Terms |
| `react`, `react-dom` | 19.3.1 | MIT |
| `snarkjs` | 0.8.0 | GPL-3.0 |
| `@noble/ciphers`, `@noble/curves`, `@noble/hashes` | 2.5.0 | MIT |
| `poseidon-lite` | 0.3.0 | MIT |

[`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt) lists all 231 packages in the runtime dependency tree with their licences, and says how to regenerate the list.
