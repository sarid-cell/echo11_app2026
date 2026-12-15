/* GET /api/supabase-config
   Returns the public project URL, the anon key and the sign-in methods to offer,
   or { enabled: false }. SUPABASE_SERVICE_ROLE_KEY is never read here.

   ECHO_AUTH_METHODS lists the methods the app may show, comma separated:
   "google", "email" or "google,email". Missing or empty means no sign-in
   button anywhere, even when the URL and key are set. Add "email" only once
   custom SMTP delivers to any address (the built-in Supabase mailer only
   delivers to the project's team). The browser also checks that Supabase has
   each provider switched on before it shows a button. */
var ALLOWED = ['google', 'email'];

function methodsFromEnv(raw) {
  var seen = {};
  return String(raw || '').split(',').map(function (m) { return m.trim().toLowerCase(); })
    .filter(function (m) {
      if (ALLOWED.indexOf(m) < 0 || seen[m]) return false;
      seen[m] = 1;
      return true;
    });
}

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ enabled: false, error: 'Method not allowed.' });
  }
  var url = String(process.env.SUPABASE_URL || '').trim();
  var anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) return res.status(200).json({ enabled: false });
  return res.status(200).json({
    enabled: true,
    url: url,
    anonKey: anonKey,
    methods: methodsFromEnv(process.env.ECHO_AUTH_METHODS)
  });
};

module.exports.methodsFromEnv = methodsFromEnv;
