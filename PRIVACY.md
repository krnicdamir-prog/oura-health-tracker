# Privacy Policy

Oura Health Tracker is a private application for the owner and invited users. Each app account is separate and each user authorizes their own Oura account.

After user authorization, the application reads activity, readiness, sleep, stress, resilience, heart health, blood oxygen, pulse, workout and session information. It stores daily numerical summaries, including cardiovascular estimates, in a private Cloudflare D1 database. It may read individual heart rate samples to calculate daily aggregates but does not persist the samples themselves or collect email, profile, tags or raw optical sensor waveforms. Users may enter their own blood pressure and pulse readings with a date and time. Averages and trends are calculated from available measurements.

Cloudflare runs the application and hosts the database. The application does not publish health measurements. If the owner explicitly authorizes the private ChatGPT connection, the application returns requested health summaries and manually entered pressure readings to ChatGPT for analysis. Access is read-only and can be revoked from the account page. No health data is returned by the connector without an active, owner-authorized OAuth token. The application cannot delete measurements through the connector. Each account can view only its own measurements. The application encrypts Oura access and refresh tokens before writing them to the database.

Users can revoke future Oura access in their Oura account settings and revoke ChatGPT access separately from the Tracker account page. This does not delete measurements previously imported into the application. Users can ask the application owner to remove their account, Oura connection and stored measurements, including manually entered readings.
