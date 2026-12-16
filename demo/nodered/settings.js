// Demo settings. Credentials are stored unencrypted (flows_cred.json) because the demo token is public.
// Do not reuse this file for a real installation.
module.exports = {
    flowFile: 'flows.json',
    credentialSecret: false,
    uiPort: process.env.PORT || 1880,
    editorTheme: { tours: false, projects: { enabled: false } },
    logging: { console: { level: 'info', metrics: false, audit: false } }
};
