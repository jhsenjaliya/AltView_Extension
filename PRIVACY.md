# Privacy Policy for AltView

Last updated: September 28, 2026

AltView is designed from the ground up to respect your privacy. This policy outlines what data AltView processes, how it is stored, and your controls.

## 1. What Data We Process

- **User Preferences**: Your chosen visual themes, panel dimensions, enabled widget types, and time-of-day rotation preferences.
- **Domain Configuration Rules**: Your custom site allowlists and blocklists, along with custom panel position overrides for specific domains.
- **Webpage Layout Geometry**: AltView temporarily inspects viewport dimensions and layout elements solely within your local browser runtime to identify empty whitespace zones. **No webpage text, form input, or personal user activity is read, collected, or logged.**

## 2. How Data Is Stored

All user preferences and domain settings are stored locally on your device using Chrome's native storage (`chrome.storage.sync` and `chrome.storage.local`). No personal data is ever stored on external remote servers.

## 3. How Data Is Used

- Local preferences are used exclusively to render your configured widgets and maintain your display settings.
- Domain rules are evaluated in-browser to determine whether AltView should activate or remain silent on specific websites.

## 4. Third-Party Services & Network Requests

- **Local-Only Guarantee**: By default, AltView operates locally without communicating with external services.
- **Optional API Content**: If you explicitly configure external API integrations (e.g. OpenWeather or NewsAPI) or enable remote card endpoints in the settings, network requests are made directly to those third-party services using the credentials you provide.
- You can turn off "External recommendations" in the AltView Configuration Center at any time to ensure 100% offline operation.
- AltView contains no analytics, telemetry trackers, or advertising SDKs.

## 5. Data Sharing & Sale

We do **not** sell, rent, monetize, or share your data with any third parties under any circumstances.

## 6. Data Retention and Deletion

All settings persist only within your local browser profile. You can reset or remove all data at any time by uninstalling the extension or clearing the extension's site data in Chrome settings.

## 7. Contact Us

If you have questions or concerns regarding this privacy policy, please open an issue on our GitHub repository: https://github.com/jhsenjaliya/XSpace.
