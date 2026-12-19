# E-Challan — M Intergraph Systems Pvt. Ltd.

A web app for creating delivery challans that look like the printed challan book. Challans are stored in MongoDB.
Each challan downloads as **one PDF**: the **Original Copy** page(s) followed by the **Duplicate Copy** page(s). Every page has the company seal in the bottom right.
## Setup

```bash
npm install
cp .env.example .env      # then set MONGODB_URI and JWT_SECRET
npm start                 # http://localhost:3000
```

| Variable        | Meaning                                                        |
|-----------------|----------------------------------------------------------------|
| `PORT`          | HTTP port (default 3000)                                       |
| `MONGODB_URI`   | MongoDB connection string                                      |
| `CHALLAN_START` | Number given to the very first challan; later ones count up from it. It is only used while the database has no counter yet. |
| `JWT_SECRET`    | Secret for signing login sessions. Use at least 32 random characters, e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Changing it signs everyone out. |

## Users and roles

- **First run:** opening the app with no accounts in the database shows *Create the admin account*. That first account is the admin.
- The admin adds users under **Users**, and can reset a user's password, make a user an admin or back again, or disable an account. Disabling signs that person out at once. Accounts are never deleted, so the record of who made each challan stays.
- Everyone can change their own password from the menu under their name (top right).

| | User | Admin |
|---|---|---|
| View, search and download challans | only their own | all |
| Create challans (one shared number series) | ✓ | ✓ |
| Edit a challan | only their own | all |
| Delete a challan | ✗ | ✓ |
| See who created or last edited a challan in the app | ✗ | ✓ (list column, *All users* filter, line on the challan page) |
| Manage users | ✗ | ✓ |

The server enforces these rules on every API call, not only in the screens. Logins are kept in an httpOnly cookie for 7 days. 10 wrong passwords in 15 minutes for one username blocks further tries for a while. Challans made before accounts existed show **—** as the creator and are visible to the admin only.

The creator's name is printed at the bottom right of every PDF page (*Created by: …*).

## Features

- Create, edit, delete and search challans. Search matches the challan number, party, address, ticket ID / location or item.
- Challan numbers come from an atomic counter in MongoDB, so two users saving at once never get the same number.
- A PDF preview in the browser showing both copies.
- **Download PDF (Original + Duplicate)** saves `E-Challan-<no>.pdf` with both copies.
- Challan numbers start at **00001** and print as 5 digits.
- **Note:** an optional note (up to 400 characters), printed in a red box at the bottom of the Product Description column.
- **Ticket ID / Location + Item name + Model No. + barcode-gun serial entry.** Each item has an optional ticket ID / location, an item name, a model number and a serial number. The PDF prints each in its own column.
  - Type the **Ticket ID / Location** and press Enter, then the **Item Name** and press Enter, then type or scan the **Model No.** and press Enter to jump to the serial box. All three stay set for every serial scanned after them.
  - Scan each serial with the USB or Bluetooth barcode gun. Each scan adds a row with the current ticket ID / location, item name, model, serial and quantity 1. Scanning while no field is selected also works.
  - You can type a serial and press Enter, or paste a list.
  - A serial already on this challan is rejected with a warning beep. A serial already on *another* challan is flagged with ⚠ and the earlier challan number, even if another user made it (the party name is then hidden).
  - Search finds challans by serial number.
- Long item lists continue onto more pages. Each page is a complete challan sheet with its own header, footer and seal.

## Files

```
server.js               Express API + static frontend
src/models.js           Mongoose models (Challan, Counter, User)
src/auth.js             Login, sessions, roles and the users API
src/pdf.js              PDF layout that reproduces the challan book page
public/                 Frontend (plain HTML/CSS/JS)
assets/seal.png         Company seal (cut from seal.jpeg, transparent background)
scripts/prepare-seal.js Re-creates assets/seal.png from seal.jpeg in dark blue ink
                        (npm run prepare-seal -- 1a237e for another colour, or -- original for the photo's purple)
```

### Logo
The colour "M" logo comes from `assets/mainlogo.png`. It appears on the PDF, in the web app header and as the browser tab icon.
The original artwork is tilted, so it is rotated 18° to stand upright (`npm run prepare-logo -- 0` keeps the original tilt).
If you replace that file, run `npm run prepare-logo`. This trims the image and regenerates `assets/logo-mark.png`,
`public/logo.png` and `public/favicon.png`. Then restart the server.

## API

Every `/api` route except `/api/auth/*` needs a login.


| Method | Path                                   | Notes                                  |
|--------|----------------------------------------|----------------------------------------|
| GET    | `/api/auth/me`                         | Current user, or `{user:null, needsSetup}` |
| POST   | `/api/auth/setup`                      | First admin only: `{name, username, password}` |
| POST   | `/api/auth/login` / `logout`           | `{username, password}`                 |
| POST   | `/api/auth/password`                   | `{current, password}` changes your own password |
| GET/POST | `/api/users`                         | Admin: list users with challan counts / add one `{name, username, password, role}` |
| PATCH  | `/api/users/:id`                       | Admin: `{name, role, active, password}` |
| GET    | `/api/challans?q=&page=&by=<userId>`   | List and search (`by` is for the admin only) |
| GET    | `/api/next-number`                     | Shows the next number without reserving it |
| POST   | `/api/challans`                        | `{partyName, address1, address2, date, note, items:[{ticketLocation, itemName, model, description /* serial no. */, quantity}]}` |
| GET    | `/api/serials/:serial?exclude=<id>`    | Which challans already have this serial (`partyName` only for challans you may view) |
| GET    | `/api/challans/:id`                    |                                        |
| PUT    | `/api/challans/:id`                    | Creator or admin                       |
| DELETE | `/api/challans/:id`                    | Admin only                             |
| GET    | `/api/challans/:id/pdf`                | Original + Duplicate copy in one PDF. Add `?download=1` to download |
