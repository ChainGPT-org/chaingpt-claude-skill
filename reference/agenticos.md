# AgenticOS — Open-Source Web3 AI Agent for X/Twitter

## Overview

- **Type:** Open-source TypeScript framework on Bun runtime
- **Purpose:** Autonomously generates and posts tweets for Web3 projects
- **AI Engine:** ChainGPT LLM (1 credit per tweet)
- **GitHub:** https://github.com/ChainGPT-org/AgenticOS

## Requirements

- Bun v1.0+, Node.js LTS
- Twitter API OAuth 2.0 (Client ID + Secret)
- ChainGPT API Key
- Encryption credentials: 32-character key, salt (hex), IV (hex)

## Environment Variables (.env)

```
PORT=8000
NODE_ENV=development
TWITTER_CLIENT_ID=
TWITTER_CLIENT_SECRET=
ENCRYPTION_KEY=          # 32 characters
ENCRYPTION_SALT=         # hex
ENCRYPTION_IV=           # hex
CHAINGPT_API_KEY=
PASSWORD_AUTH=
```

## Installation

The AgenticOS repository is archived and can't be cloned any more, so there is nothing to install from it. Don't fetch a
copy from anywhere else: it would run next to your X, ChainGPT and encryption keys. Build a new agent on the ChainGPT LLM
API instead (`reference/llm-chatbot.md`).

If you already run your own fork: commit its lockfile, install with `bun install --frozen-lockfile`, and start it the
first time with test keys only.

## Tweet Schedule Format (data/schedule.json)

```json
{
  "05:10": {
    "type": "market_insight",
    "instruction": "{{persona}} Create a tweet (less than {{maxLength}} characters) about crypto market."
  }
}
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/login` | Initiates Twitter OAuth 2.0 |
| GET | `/api/login/callback` | OAuth callback |
| POST | `/api/webhook/register` | Register webhook URL with ChainGPT |
| POST | `/api/webhook/` | Receives ChainGPT news events |

## ChainGPT Webhook APIs

| Method | URL | Description |
|--------|-----|-------------|
| GET | `https://webapi.chaingpt.org/category-subscription/` | List categories + subscriptions (header: `api-key`) |
| POST | `https://webapi.chaingpt.org/category-subscription/subscribe` | Subscribe to categories: `{"categoryIds": [2, 3]}` |

## Twitter Developer Setup

1. Go to developer.twitter.com and create a Project & App with OAuth 2.0
2. Set callback URL: `https://your-domain.com/api/login/callback`
3. Client Type: **Confidential**
4. Required scopes: `tweet.read`, `tweet.write`, `users.read`, `offline.access`
5. Character limits: Free = 280 chars, X Premium = 4,000 chars

## Project Structure

```
AgenticOS/
  data/
    schedule.json
  src/
    config/
    controllers/
    jobs/
    routes/
    services/
    types/
    utils/
    index.ts
```

## Deployment

For a fork you already have, on Render: connect it as a Web Service with build command `bun install --frozen-lockfile`,
then set the environment variables.
