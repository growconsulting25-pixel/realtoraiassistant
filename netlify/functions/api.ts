import type { Context } from "@netlify/functions";
import { route } from "../../src/server/router";

export default async (req: Request, context: Context) =>
  route(req, { ip: context.ip, waitUntil: (p) => context.waitUntil(p), selfHost: new URL(req.url).host });

export const config = { path: ["/api/*", "/w/*", "/demo"] };
