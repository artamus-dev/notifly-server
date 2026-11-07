# Fetch a user-provided receipt mailbox

Notifly will fetch transaction emails over IMAP from a dedicated mailbox supplied by the user and process them within the user's deployment. The existing mail server owns domain configuration and mail delivery; this preserves Notifly's LAN-only API without requiring a Notifly-operated receiver, a publicly reachable delivery webhook, or an embedded SMTP service. This choice adds mailbox credential and polling responsibilities to Notifly, while keeping mail hosting with infrastructure the user already controls.
