import { token } from '@solobrand/core';
import type { HttpContext, HttpTokens, Router } from '../contracts.js';

export const httpTokens: HttpTokens = {
  context: token<HttpContext>('http.context'),
  router: token<Router>('http.router'),
};
