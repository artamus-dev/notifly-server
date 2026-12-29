---
name: Notifly server dashboard
description: The Checked Receipt adapted to a private, operational web ledger.
colors:
  canvas: '#0a0810'
  night: '#110d17'
  plum: '#1a1422'
  line: '#3a2f4c'
  gata: '#f4f0f8'
  muted: '#b5abc6'
  lilac: '#cbb6ff'
  halaya-deep: '#26134a'
  halaya: '#3a1f66'
  error-dark: '#ffb4ab'
  light-canvas: '#f4f0f8'
  light-surface: '#fcfaff'
  light-raised: '#eae3f2'
  light-line: '#c7bbd5'
  light-text: '#21182e'
  stone-violet: '#5f5675'
  light-accent: '#6131c3'
  light-on-accent: '#fffaff'
  mist: '#e8deff'
  error-light: '#9d201c'
typography:
  headline:
    fontFamily: 'Ledger, system-ui, sans-serif'
    fontSize: '2rem'
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: '-0.035em'
  title:
    fontFamily: 'Ledger, system-ui, sans-serif'
    fontSize: '1.15rem'
    fontWeight: 600
    letterSpacing: '-0.02em'
  body:
    fontFamily: 'Ledger, system-ui, sans-serif'
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: 'Ledger, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 600
  amount:
    fontFamily: 'Ledger, system-ui, sans-serif'
    fontSize: '1.6rem'
    fontWeight: 700
    letterSpacing: '-0.03em'
    fontFeature: 'tnum'
  code:
    fontFamily: 'ui-monospace, monospace'
    fontSize: '0.82rem'
rounded:
  badge: '6px'
  control: '9px'
  device-row: '11px'
  panel: '14px'
  full: '50%'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '20px'
  xxl: '24px'
components:
  button-primary:
    backgroundColor: '{colors.lilac}'
    textColor: '{colors.halaya-deep}'
    rounded: '{rounded.control}'
    padding: '10px 17px'
  button-secondary:
    backgroundColor: '{colors.night}'
    textColor: '{colors.gata}'
    rounded: '{rounded.control}'
    padding: '10px 17px'
  button-danger:
    backgroundColor: 'transparent'
    textColor: '{colors.error-dark}'
    rounded: '{rounded.control}'
    padding: '10px 17px'
  button-quiet:
    backgroundColor: 'transparent'
    textColor: '{colors.muted}'
    rounded: '{rounded.control}'
    padding: '10px 17px 10px 0'
  input:
    backgroundColor: '{colors.night}'
    textColor: '{colors.gata}'
    rounded: '{rounded.control}'
    padding: '11px 12px'
    width: '100%'
  navigation-selected:
    backgroundColor: '{colors.halaya}'
    textColor: '{colors.lilac}'
    rounded: '{rounded.control}'
    padding: '12px 15px'
  badge:
    backgroundColor: '{colors.halaya}'
    textColor: '{colors.lilac}'
    rounded: '{rounded.badge}'
    padding: '3px 7px'
  panel:
    backgroundColor: '{colors.night}'
    textColor: '{colors.gata}'
    rounded: '{rounded.panel}'
    padding: '24px'
  device-row:
    backgroundColor: '{colors.night}'
    textColor: '{colors.gata}'
    rounded: '{rounded.device-row}'
    padding: '19px'
    width: '100%'
---

# Design System: Notifly server dashboard

## Overview

**Creative North Star: "The Checked Receipt"**

Notifly is a quiet violet ledger. Its web dashboard brings the app's open ring and checked circle into device approval: access waits for a deliberate decision, while linked access and recent contact remain distinct. Calm, private, compact surfaces make permissions and amounts easy to inspect.

This is an inherited web adaptation of the [Notifly app baseline](C:/Users/kryoware/.t3/worktrees/notifly/t3-903faf93/DESIGN.md), not a replacement identity. The shipped web source is `public/styles.css`, `public/index.html`, and `public/app.js`. It retains the Ube world, flat plum depth, lilac actions, tabular money, and ring/check language. It uses native web controls, self-hosted Geist, and compact web radii. Android Material 3 structure, app-only palettes, Fraunces, and Geist Mono are not implemented on this surface.

**Key Characteristics:**

- Dark by default, with a persistent light option using the same semantic roles.
- Flat violet surfaces with visible dividers and restrained accent use.
- Approval state, permissions, and last contact remain separately readable.
- Dense desktop tables become labeled records on mobile.
- Self-hosted type and icons; motion only responds to interaction.

## Colors

The normative frontmatter records the colors used by the web implementation. CSS custom properties resolve them by theme; component tokens above show the dark default. Sidecar tonal ramps are generated swatch previews, not additional runtime palette steps.

### Primary

- **Lilac** is the dark action, link, income, chart-bar, linked-check, focus, and selected-text color. **Halaya Deep** is its action text; **Halaya** is its selected container.
- **Light Accent** and **Light On Accent** fill the same roles in light mode; **Mist** becomes the selected container. This web accent is the value in the stylesheet, rather than the app's light Ube swatch.

### Neutral

- **Canvas** is the deepest background. **Night** holds the rail, panels, fields, and table bodies. **Plum** lifts table headers, notices, loading surfaces, and navigation hover states. **Line** defines structure.
- **Gata** is dark foreground text; **Muted** carries supporting text and labels. The web's more legible muted color supersedes the provisional inherited secondary-text swatch.
- **Light Canvas**, **Light Surface**, **Light Raised**, **Light Line**, **Light Text**, and **Stone Violet** fill those roles in the optional light theme.
- **Error Dark** and **Error Light** mark errors and destructive controls. Expense values keep normal foreground text.

**The One Light Rule.** Use the action accent for actions, selection, income, linked state, and chart data; quiet supporting surfaces use neutral roles.

**The No-Red-Ink Rule.** Expenses use foreground text and a minus sign; income uses the accent and a plus sign. Reserve danger color for failures and destructive actions.

## Typography

**Body and heading font:** Geist, self-hosted at `public/fonts/geist.woff2` under the CSS family name `Ledger`, with system sans fallbacks. Its variable weight range is 100–900. Code uses the platform monospace stack.

Geist carries both the human voice and the operational data in this web build. There is no separate serif display role. Body copy is limited to 70 characters where the shared paragraph style applies; empty-state descriptions narrow to 50 characters.

### Hierarchy

- **Headline:** the frontmatter headline role is the workspace heading; mobile reduces it to 1.6rem. The sign-in headline is 2.6rem on desktop and 2.2rem on mobile, using the same weight and tracking.
- **Title:** the frontmatter title role is a section heading. Ordinary subheadings use 1rem/600; selected-device titles use 1.4rem.
- **Body:** the frontmatter body role is the base; desktop table content is 0.875rem. Navigation uses 0.9rem/500, reducing to 0.8rem on mobile.
- **Label:** form labels use the frontmatter label role. Hints use 0.8rem, table headings and state labels 0.78rem, badges 0.7rem.
- **Amount:** Insights totals use the frontmatter amount role and reduce to 1.4rem on mobile. Table money uses 600 weight and tabular figures, aligned right on desktop.
- **Code:** credentials and request examples use the frontmatter code role; long values wrap rather than escape their container.

**The Full Amount Rule.** Keep money in tabular figures at full foreground contrast. Preserve signs, centavos, and explicit transfer-fee labels.

## Layout

The desktop shell has a fixed navigation rail (220px), a main margin matching the rail, 38px main gutters, and a main maximum width of 1750px. The contact bar is 74px high. Workspace headings have 34px top and 30px bottom padding. Content uses small repeated gaps from the frontmatter scale; panels use 24px padding.

At 1100px and below, the rail narrows to 190px and main gutters to 24px. Four Insights totals become two columns; the spending/category split becomes one column. Device list and details still share two columns, with a minimum 270px detail column.

At 767px and below, the rail becomes a static header with horizontally scrollable navigation. Main gutters become 18px, the contact bar 48px, panels 20px, forms one column, and device list/details stack. Headings and actions wrap or stack. Insights totals retain two columns. User chat messages reduce their left inset from 12% to 5%.

Tables retain semantic headers, while mobile rows display as individual labeled records. Each cell receives its column name as `data-label`; a visible 84px label column sits beside wrapping content. Supporting text and actions stay in the content column. Desktop money alignment changes to left alignment within mobile records.

The compact overview flows from an optional approval-attention strip to linked devices, then the six latest ledger entries. It has no webhook or primary-protection side cards. Device management uses an approval-first directory and adjacent details; Webhooks, Ledger, Insights, Cash flow, and Ask your ledger are dedicated workspaces. These are this dashboard's surface compositions, not a template for every future Notifly product.

## Elevation & Depth

Depth is tonal and flat: canvas, surface, raised fill, and thin dividers establish hierarchy. Panels, controls, navigation, tables, and notices have no box shadows or gradients. Selection uses the dedicated violet container and accent border/text, rather than lifting an element.

Interaction transitions animate background, text, and border colors over 150ms with `ease`, only when reduced motion is not requested. Button press moves down by 1px; hover brightens the button. There is no entrance choreography, marketing scroll motion, or animated chart reveal.

A refresh keeps the current content, scroll position, and focus until the new content is ready. The loading surface appears only on a page change, and only after 200ms. Typed drafts, the ledger filters, selection and open editor, pairing codes, and new webhook credentials survive a refresh.

## Shapes

Panels and table wrappers use the shared panel radius; fields, navigation items, and ordinary buttons use the control radius. Device rows are slightly softer than controls; small badges use the badge radius. Thin borders define containers without heavy frames.

The brand is a circular outline with a simple check built in CSS. Pending state is a small open ring. Linked state uses a Phosphor check-circle silhouette. These are semantic shapes, accompanied by visible words.

## Components

### Buttons

Compact and direct. Primary buttons use the accent/on-accent pair, 600 weight, a transparent 1px border, and a 44px minimum height. Secondary buttons use the surface/text pair with a visible divider border. Danger actions are transparent with danger text and border. Quiet theme/sign-out controls are transparent with muted text and no left padding.

All buttons brighten on hover and move down 1px on press. Disabled controls have 0.55 opacity and do not move. Keyboard focus uses a 2px accent outline offset by 4px; preserve this for links and fields too.

### Chips / badges

Small, informational badges use selected fill, accent text, and the badge radius. Primary protection and approval status are explicit phrases, not color-only indicators. Badges are not interactive filters.

### Cards / containers

Panels use a surface fill, 1px divider border, and shared panel radius. The approval-attention strip uses selected fill with the same border/radius and 20px vertical/24px horizontal padding. Empty states are quiet centered text, not illustrations or promotional panels. Notices use raised fill, stay in view while the page scrolls, and carry a Dismiss button; errors change the text to danger.

### Inputs / fields

Native inputs, selects, and textareas use a surface fill, divider border, control radius, accent caret, and 11px/12px padding. Labels sit above the control, and help text remains visible beneath it. Textareas have a 125px minimum height and vertical resize. Search, period selection, and timezone text stay near their results. The sign-in token is a password field; one-time credentials use a selected-fill wrapping code container.

### Navigation

Seven destinations share a text-and-icon row. Icons are self-hosted Phosphor regular SVGs, rendered as current-color CSS masks: house, devices, plugs-connected, receipt, chart-bar, arrows-left-right, and chat-circle-text. They are 20px on desktop and 17px on mobile. Hover uses the raised fill and foreground text; `aria-current="page"` uses the selected fill and accent. Keep visible text alongside icons and a skip link before the rail. Navigation is hidden while signed out. Devices carries a badge with the number of pending devices. On mobile the current destination scrolls into view.

### Device approval and detail

Pending devices appear before linked devices and expose approval actions directly under their row. The default selected device is pending when available. Row selection uses selected fill and an accent border, with `aria-pressed` reflecting selection. A secondary “Approve for household only” button sits beside Approve, and the details panel says what each one grants. Details show model, app version, paired time, contact, and permissions. Primary devices receive a protected label and no revoke control.

**The Ring-and-Check Rule.** Pending access is an open ring with “Needs approval”; linked access is a checked circle with its label; revoked access is a struck circle with its label. Last-contact text is a separate presence signal, never proof of approval.

### Ledger and Insights

Ledger rows pair a title/category/type group with a tabular signed amount, source, and date. Fees remain subordinate labeled amounts. Manual entry takes amounts in pesos and converts them to exact centavos; the fee field is enabled for transfers only. On the Ledger page each row adds a checkbox, the account and labeled Edit and Duplicate buttons; the editor opens in a raised row beneath its entry. The bulk bar is a panel that sticks to the bottom of the view while entries are ticked, so ticking never moves the rows. Entries that cannot be changed carry a “Locked” badge, explained above the list. Insights totals sit in a flat divider-bounded strip, followed by spending bars and category amounts, each with a thin bar relative to the largest category. A text line above the chart names the highest day and follows the pointer. The shared period filter offers 7, 15, or 30 days, month to date, and a year review with a labeled numeric year field; the current year is year to date, while earlier selections cover a full year. Chart endpoints are readable HTML text beneath the SVG; exact date, spending, and income values remain available in a semantic disclosure table. Do not shrink labels into the SVG coordinate system.

### Cash flow

Two date fields filter the page. A two-column flow diagram draws peso transfers from sending accounts to receiving accounts as accent bands, wider for more money, with account names and totals as HTML text beside them. Every band uses the one accent; position and labels carry identity. A text line above names the largest pair and follows the pointer. Selecting a band, or a pair in the labeled “Show” field, limits the transaction list below to that pair, and the other bands fade. The exact figures stay available in a disclosure table. Missing names read “Unknown account”.

### Ask your ledger

Conversation messages use ordinary surface panels; user messages use selected fill and a small left inset. The composer carries a plain-language data-sharing disclosure and an explicit consent checkbox before sending. The sent question appears at once with a waiting message, and the answer arrives even if the owner opens another page. Setup guidance, empty state, and report download use the same native controls and quiet surface language.

## Do's and Don'ts

### Do:

- **Do** resolve shared colors through the stylesheet's theme roles and preserve the dark default with an optional light theme.
- **Do** keep approval, permissions, and contact readable as separate facts.
- **Do** pair rings and checks with visible status labels.
- **Do** keep signed amounts tabular and readable, with fees explicitly labeled.
- **Do** preserve labeled mobile records and the chart's readable HTML labels and exact data table.
- **Do** retain visible keyboard focus, native form labels, and reduced-motion behavior.

### Don't:

- **Don't** use red as the normal expense color or accent fills as decoration.
- **Don't** add shadows, gradients, marketing scroll choreography, or AIDA page staging to this operational dashboard.
- **Don't** turn icons into unlabeled navigation or use text glyphs as icon substitutes.
- **Don't** restore webhook or primary-protection side cards to the approved compact overview.
- **Don't** copy app-only serif, Material components, palette options, or dp measurements into the web system without an implemented requirement.
- **Don't** put real ledger content or credentials into design examples; label synthetic sample data explicitly.
