# Jalaram Imitation Jewellery – Material Management (Stage 1 + Stage 2)

Material inventory and team member consumption tracking: purchase → issue to team → design-wise consumption → return, all in one database.

## What is inside

| Section | Where |
|---|---|
| Main Dashboard (stock boxes, colour stock indicator, low stock alert, design-wise & member-wise usage) | Dashboard |
| Material Master (each MM size separate, Maximum Stock Capacity) | Material Master |
| Material In-Stock (purchase from party) / Out-Stock | Material In-Stock, Material Out-Stock |
| 1. Team Member Master (add / edit / deactivate) | Team Members |
| 2. Material Issue (many materials in one entry, unique Issue No, stock reduces at once, issue slip) | Material Issue |
| 3. Material Return (only actually returned pieces go back to stock) | Material Return |
| 4. Material Consumption (one row per design) | Consumption Entry |
| 5. Team Member Material Account | Member Account |
| 6. Design-wise Material Usage Report (date-wise & design-wise search, cost) | Design-wise Usage |
| 7. Automatic colour stock indicator (RED / ORANGE / YELLOW / GREEN), live refresh | Dashboard, Material Master |
| 9. Material Transaction History (10 questions answered + full ledger) | Material History |
| 11. 9 reports in Excel and PDF | Reports & Export (+ Excel/PDF on every list) |
| Users & roles | Users (admin) |

## Stock rules (enforced inside the database, cannot be bypassed)

- Available Company Stock = Opening Stock + Purchase In − Issued + Returned − Other Out-Stock
- Team Member Pending = Total Issued − Actual Used − Returned
- No stock can go negative: an issue / out-stock larger than available, or a return / consumption larger than pending, is refused.
- Returned pieces go back to company stock and can be issued to another member.
- Every transaction stores Date, User Name and a Transaction ID (PUR-, OUT-, ISS-, RET-, CON-).
- Only admin can delete a wrong entry, and only when it does not make stock negative.
- Stock % = Available ÷ Maximum Stock Capacity × 100 → 0–25 RED, 25–50 ORANGE, 50–75 YELLOW, 75–100 GREEN.
- Material cost = used pieces × average purchase rate (falls back to the rate in Material Master).

## Technology

- Front end: plain HTML / CSS / JavaScript (no build step) – `index.html`, `css/`, `js/`
- Database & login: Supabase (Postgres + Row Level Security). SQL in `supabase/migrations/`
- Hosting: Vercel (static)

## First-time setup

1. Open the website and click **New user? Create account**. **The first account created becomes Admin.**
2. Confirm the email Supabase sends, then sign in.
   In Supabase → Authentication → URL Configuration, set **Site URL** to the Vercel website address so confirmation links open the website.
3. Admin → **Users**: add the email of each staff member; they then create their account with that email.
4. Add materials (with Maximum Stock Capacity) and team members, then start entries.

## Run locally

Any static server works, e.g. `npx serve .` and open http://localhost:3000.
Supabase URL and publishable key are in `js/config.js`.
