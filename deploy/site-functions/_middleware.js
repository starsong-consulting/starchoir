// Every hostname other than starchoir.com (www and anything else attached) redirects there; pages.dev previews are served as is.
const CANONICAL = 'starchoir.com';

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname === CANONICAL || url.hostname.endsWith('.pages.dev')) return next();
  url.hostname = CANONICAL;
  url.protocol = 'https:';
  url.port = '';
  return Response.redirect(url.toString(), 301);
}
