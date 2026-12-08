# ListenFeed

An open-source, TikTok-style infinite scroll feed for English listening practice. Each card is a listening question: audio auto-plays on entry, answer options fade in near the end, and you can tap to answer or replay endlessly.

**Live Demo**: [listenfeed-tau.vercel.app](https://listenfeed-tau.vercel.app)

## Features

- **Infinite Listening Feed**: Scroll through audio questions with auto-play on the active card and unlimited replays.
- **Listen First, Answer Next**: Focus on the audio first; options fade in near the end for quick one-tap selection.
- **Pure Static Architecture**: Statically exported frontend with CDN-delivered audio and paginated feed snapshots—zero runtime database queries.
- **Smart Deduplication**: Tracks seen items client-side and prioritizes fresh, unheard content.

## Tech Stack

- **Frontend**: Next.js (Static Export) · React · TypeScript
- **Storage & Delivery**: Cloudflare R2 · Neon Postgres · Vercel

## Local Development

```bash
npm install
npm run dev
```

See `.env.example` for environment variables (set `NEXT_PUBLIC_MEDIA_BASE_URL` to your public media base URL).

```bash
npm test       # Run unit tests
npm run build  # Build static export (outputs to out/)
```

## Contributing

Issues and Pull Requests are welcome.
