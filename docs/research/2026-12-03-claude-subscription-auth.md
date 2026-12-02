# Research: Claude subscription auth for headless agents (Q-002)

_Date: 2026-12-03 · Sources: official Anthropic pages, read 2026-12-03_

## Question
Can the factory run its agents unattended on a home server using the owner's Claude subscription (Pro/Max) instead of a pay-per-use API key?

## Findings

### 1. What's permitted ([legal & compliance](https://code.claude.com/docs/en/legal-and-compliance))
- Subscription (OAuth) login is meant for **ordinary use of Claude Code and other native Anthropic apps**, including an end user signing in to the **unmodified Claude Code binary** with their own subscription.
- **Not allowed:** third-party developers offering Claude.ai login, routing requests through subscription credentials on behalf of users, or collecting/storing/intermediating Claude.ai credentials or session tokens.
- Products/services built on the **Agent SDK should use API-key auth** (Claude Console or a cloud provider).
- **Gap:** the policy doesn't explicitly cover one person automating their *own* work with the Agent SDK on their own subscription. Advertised limits assume "ordinary, individual usage", and heavy unattended automation may fall outside that.

### 2. Usage accounting ([plan usage limits](https://support.claude.com/en/articles/15036540-use-the-claude-plan-usage-limits), [monthly API credits](https://support.claude.com/en/articles/17154008))
- When signed in with a Claude plan, `claude -p` and Agent SDK usage **draw from normal subscription limits**. A June 15, 2026 change that would have split them was paused, with no end date given.
- **Max ($100/mo), Ultra ($200/mo) and Team plans include monthly API credits**, usable *only* with an API key from a linked Console org. **Pro is not eligible.** Credits don't roll over, and requests stop when they run out unless you've bought extra credit or turned on auto-reload.

### 3. Headless auth mechanics ([authentication](https://code.claude.com/docs/en/authentication), [headless](https://code.claude.com/docs/en/headless))
- `claude setup-token` creates a **1-year OAuth token**, which you set as `CLAUDE_CODE_OAUTH_TOKEN`. It is intended for CI and scripts where a browser login isn't possible.
- Credential precedence (highest first): cloud provider → `ANTHROPIC_AUTH_TOKEN` → `ANTHROPIC_API_KEY` → `apiKeyHelper` → `CLAUDE_CODE_OAUTH_TOKEN` → profile → `/login`. **A stray `ANTHROPIC_API_KEY` silently overrides the subscription.**
- `--bare` is recommended for scripted calls and **will become the default for `-p` in a future release**. **Bare mode never reads OAuth/subscription credentials** and only uses an API key. This is a forward risk for subscription-based automation.
- `claude auth status --text` shows when the login expires. `-p` warns on stderr when fewer than 10 days are left.

## Conclusion
Feasible, with constraints:
1. Drive the **unmodified Claude Code CLI** (`claude -p`, stream-json output) with the owner's own `CLAUDE_CODE_OAUTH_TOKEN`. This is the clearest permitted path. Don't embed the Agent SDK with subscription OAuth.
2. Make the model-auth layer **pluggable**: if `-p` defaults to `--bare`, the policy tightens, or limits bite, switch to an API key (Max/Ultra monthly credits first, then paid).
3. Usage counts against plan limits, so FR-018's pause-on-limit and queueing are essential.
4. Never set `ANTHROPIC_API_KEY` in subscription mode. Monitor token expiry.
