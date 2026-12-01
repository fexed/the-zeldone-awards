# The Zeldone Awards

A small, shared awards night for a group of friends. Nominate games, vote, then reveal the results together.

The **2025 results** tab is a read-only archive of the previous edition; it is separate from the current nominations, votes and presentation.

## Run it

Install Node.js 18 or newer and run `npm ci`, then `npm start`. Open http://localhost:3000. Without Telegram configuration, browsing and the 2025 archive work, but nominations, voting and host controls are disabled.

### Configure Telegram sign-in

1. Create a Telegram bot with [@BotFather](https://t.me/botfather), then open the BotFather mini app, select the bot and choose **Login Widget**. Keep the default RS256 signing algorithm.
2. Choose the app's public HTTPS origin, for example `https://awards.example.com`. Add that origin and the exact callback URL `https://awards.example.com/auth/telegram/callback` to the bot's **Allowed URLs**. Obtain the Client ID and Client Secret from the same Login Widget settings. These are not the bot token.
3. Configure the following environment variables on the server. Store the client secret in your host's secret manager; do not commit it or share it in chat.

   | Variable | Value |
   | --- | --- |
   | `APP_ORIGIN` | Exact public origin, without a trailing slash or path, e.g. `https://awards.example.com` |
   | `TELEGRAM_CLIENT_ID` | Login Widget Client ID from BotFather |
   | `TELEGRAM_CLIENT_SECRET` | Login Widget Client Secret from BotFather |
   | `TELEGRAM_ORGANIZER_IDS` | Comma-separated numeric Telegram IDs of organizers |

4. To find an organizer's ID, start the configured app, sign in with that person's Telegram account, and read **Telegram ID** on the page. Add it to `TELEGRAM_ORGANIZER_IDS` and restart the app. Each organizer then signs in again. Only those accounts can advance phases.

Telegram's [login documentation](https://core.telegram.org/bots/telegram-login) describes the bot and allowed-URL setup. The app uses Telegram's OpenID Connect authorization-code flow with PKCE and validates the signed ID token on the server. It requests only `openid` and `profile`, not a phone number or messaging permission.

If sign-in fails, inspect the server's deployment logs for `Telegram sign-in failed:`. A missing cookie or login attempt can indicate a browser change, a server restart, or multiple server instances; a token exchange failure can indicate mismatched Login Widget credentials or an unregistered callback URL. The diagnostics do not include callback parameters or credentials. Do not share full logs or callback URLs, which may contain sensitive data from other components.

### Hosting and data

Telegram login does not host the app. Run one Node process on an always-on server, behind an HTTPS reverse proxy that forwards requests to its private HTTP listener. Set `APP_ORIGIN` to the external HTTPS origin. The server binds to `127.0.0.1` by default; configure `HOST` only if your hosting platform requires another private bind address, and do not expose the unencrypted backend to the internet. Set `PORT` as needed. HTTP is accepted only for localhost development; Telegram must also accept the registered development callback, otherwise use your HTTPS deployment.

Data is saved to `data/awards.json` on the host, or the file specified by `AWARDS_DATA_FILE`. Use persistent storage and back it up: the file contains account identifiers, nominations and votes and must not be public. To start a new awards night, stop the server and move or delete the data file; this removes all nominations and votes. Sessions are held in memory and expire after seven days or a server restart, requiring users to sign in again. Use a single server instance; multiple instances cannot safely share the JSON file or in-memory sessions. Run `npm test` for the flow tests.

## How it works

- The current edition includes the [2026 Game Awards nominees](https://gameinformer.com/2026/11/17/here-are-the-nominees-for-the-game-awards-2026) in matching categories; Best Roguelike, Best Speedrun, Best Streamer and Best Retrogame start empty. Defaults are combined with group nominations without adding proposals or votes to the data file.
- Anyone with a Telegram account can sign in and nominate one game per category. Picks can be changed until voting opens. Matching ignores case, accents and punctuation, recognizes final Roman numerals I–X as numbers, and recognizes numbered GTA, RDR and FF titles as Grand Theft Auto, Red Dead Redemption and Final Fantasy. Other abbreviations and spelling differences are not guessed.
- Only a configured organizer can advance the shared phase using the host control. The change is irreversible in the app: opening voting closes nominations, and starting the show closes voting. Other browsers can use Refresh to see the new phase.
- Vote for one nominated game per category using the nominee cards; votes can be changed until voting closes. Self-votes are allowed. Categories without nominations cannot be voted on. Cards show Steam cover art only when Steam's store search returns an exact title match; a placeholder is shown when no reliable match or image is available.
- Organizers can review nominees, the total valid votes in each category and the number of unique voters across current categories, without seeing per-nominee totals, add or rename nominees before the presentation, or remove them before voting begins. Manually added nominees are separate from members' proposals and do not cast votes. The review previews the same cover art used on voting cards; organizers can force a cover with a Steam app ID/store link or a direct HTTPS image URL. Steam IDs are verified and converted to a Steam image URL; direct image URLs are validated but never fetched by the server. **Use automatic** clears the override and restores title lookup. The preview updates as the title is edited. Renames preserve existing proposals, votes and cover overrides. Removals are locked once voting opens, without revealing whether any nominee received votes; all edits are locked once the presentation starts. Removed nominees remain suppressed, including their original proposals and default entries.
- During voting, organizers can merge a duplicate into another nominee in the same category. Its votes move to the destination and its original nominations remain recorded; the destination's cover is retained. The merge does not display vote counts and cannot be undone in the app.
- Saving a pick leaves unsaved selections in other categories intact. Save each category before refreshing or leaving the page.
- Only a configured organizer can start and control the presentation; share their screen with the group. Use the buttons, arrow keys or space bar to show the nominees, the top three, and finally the winner. The top-three screen is alphabetical and has no percentages or ranking, so it does not identify the winner; percentages appear only on the winner screen. Only games with votes are ranked; if just one game received votes, all nominees are shown as finalists to avoid revealing the winner early. Ties at third place are included, and tied first-place games share the award. Percentages are rounded from valid votes in that category and may not add up to exactly 100%. A category with no votes has no winner.

The categories and default nominees are fixed for the current edition; they do not automatically update each year. Starting a new awards night by removing the data file does not remove these defaults. Nominations and voting follow the 2025 category order where applicable, with Game of the Year first and Best Retrogame last; categories not in the 2025 archive appear before Best Retrogame. Game of the Year is presented last. Removed categories are hidden from the current edition but their existing records are retained in the data file; the 2025 archive is unchanged. Telegram accounts identify voters, not individual humans: someone with multiple Telegram accounts can participate more than once. Records from the old name-only sign-in are left in the data file but excluded from nominations and results; they are not migrated. The presenter should not inspect the data file or make direct reveal requests before the show. No results are sent to the presentation until their corresponding reveal step.