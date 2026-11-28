import { greet } from '../app/greet.js';

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/hello') {
      const { heavy } = await import('../app/heavy.js');
      return new Response(greet(heavy()));
    }
    return new Response('not found', { status: 404 });
  },
};
