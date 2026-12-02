# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 1.1.x   | Yes       |
| < 1.1.0 | No        |

## Security & Privacy Model

- **100% Local Read-Only Scanning**: `agent-usage-radar` inspects local AI tool telemetry files and SQLite databases in read-only mode without modifying source logs.
- **Zero Telemetry & Zero-PII Projection**: Exported JSON/HTML reports and MCP responses pass through `projectPublicReport` and `assertZeroPii`, stripping user paths, hostnames, emails, prompts, and credentials.
- **Strict Loopback & CSP**: The local UI binds strictly to `127.0.0.1`, enforces dynamic SHA-256 `Content-Security-Policy` script hashes, and requires a same-origin session token for manual rescans.

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories:

https://github.com/augustfu-droid/agent-usage-radar/security/advisories/new

Please do not open public GitHub issues for undisclosed security vulnerabilities. We aim to acknowledge reports within 48 hours and ship a fix as quickly as possible.
