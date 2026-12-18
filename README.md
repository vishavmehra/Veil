# Veil

Answers cross. Data stays.

Veil is an Atlassian Forge app for Jira Service Management, Jira and Confluence, built for Codegeist 2026. A customer's log or trace file is read in their own browser and never uploaded. A vendor's engineer or AI agent sends small typed questions. A type checker decides from the question's text alone whether the answer may leave, charges a per-partner budget in bits, and only then is the question answered locally. Every crossing is listed in the Inspector on both sites.

The full source and documentation will be published in this repository before judging.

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

## Licence

MIT. See [LICENSE](LICENSE). The app bundle and circuits include third-party components under their own licences, including snarkjs and circomlib (GPL-3.0); these are listed in the full release.
