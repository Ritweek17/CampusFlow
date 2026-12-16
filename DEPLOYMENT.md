# Cloudflare deployment

The public frontend and API run on Cloudflare Pages in advanced Worker mode. The Pages Worker binds to the existing `campusflow-db` D1 database and to the `QueueHub` Durable Object exported by the `campusflow` Worker. The latter remains deployed as a private backend because Pages binds to its Durable Object namespace; its `workers.dev` route and preview URLs are disabled.

The public Pages project is `getcampusflow.pages.dev`. The Pages Worker serves requests only when the hostname matches that exact production URL, so deployment-specific preview hostnames return 404. The previous `campusflow-4oq.pages.dev` project has been removed.

The root `wrangler.jsonc` is the Pages configuration used by Git deployments. Its output directory, `pages/dist`, matches the connected Pages build command. The retained standalone Worker configuration lives in `wrangler.worker.jsonc` and is used by `bun run deploy:workers`.

## First-time Pages setup

The Pages project is already created. Upload the private runtime and bootstrap secrets once:

```sh
bunx wrangler pages secret bulk ../.dev.vars --project-name getcampusflow --cwd pages
```

Then build and deploy Pages:

```sh
bun run deploy
```

The default deploy script now deploys Pages. Use `bun run deploy:workers` only to deploy the retained Worker endpoint and its Durable Object class.

## Bootstrap credentials

Production demo seeding, demo login shortcuts, and demo reseeding are disabled. The first API request creates the initial admin and staff accounts from these secrets and leaves the queue empty. The admin email is `admin@campus.edu`; generated passwords are available in the ignored `.dev.vars` file on the deployment machine. Keep that file private and never commit it.

The local MP4 source is `public/brag/brag.mp4`.

## Showcase demo accounts

The Staff and Admin sign-in screens offer one-click demo sessions. These use the separate `campusflow-demo-db` D1 binding, which is initialized with synthetic queue data on the first demo login. Queue and admin actions run against the demo database through isolated QueueHub operations; demo events are not broadcast to the live campus display. Keep `DEMO_ACCESS_ENABLED` set to `true` only when the public showcase should offer demo sign-in.
