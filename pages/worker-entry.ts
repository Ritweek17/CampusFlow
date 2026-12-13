import type { ExecutionContext } from '@cloudflare/workers-types';
import worker, { type WorkerEnv } from '../src/worker/index.ts';

const PUBLIC_HOST = 'getcampusflow.pages.dev';

export default {
	fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> | Response {
		if (new URL(request.url).hostname !== PUBLIC_HOST) {
			return new Response('Not found', { status: 404 });
		}

		return worker.fetch(request, env, ctx);
	},
};
