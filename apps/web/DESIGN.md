# English Space interface

## Design tokens

`src/tokens.css` is the source for color, type, spacing, and corner values. Components in `src/styles.css` consume the tokens. Telegram selects the light or dark scheme inside the Mini App, and the system preference selects it in a browser.

| Category | Values and usage |
| --- | --- |
| Color | Use a soft gray canvas and white cards in light mode, and a near-black canvas and graphite cards in dark mode. Pink highlights calendar entries and the active destination. Semantic colors identify status and feedback. |
| Type | Self-host Inter Variable with Cyrillic support and use the system font as a fallback. Use 12 px for mobile navigation captions, 14 px for supporting text, 16 px for body, 20 px for section titles, and 32 px for the access-page title. |
| Spacing | Use 4, 8, 12, 16, 20, 24, 28 and 32 px via `--space-1` through `--space-8`. A filled container's padding on an axis is at least as large as its gap on that axis. For example, cards have 12 px padding and a 12 px gap. System safe-area insets add to the layout padding. |
| Corners | Use the 16 px `--radius-filled` token for cards and controls. The mobile dock and its selected destination use pill shapes, with a circular shortcut beside the dock. |

Section labels stay visible in navigation. The workspace title is visually hidden and still receives focus on route changes. Functional section headings remain visible. Token extraction follows the public [Impeccable Extract workflow](https://impeccable.style/docs/extract/).

## Calendar update

The lesson list uses flat rows with a pink event rail, stacked times and a disclosure for lesson actions. The calendar title and calendar icon toggle the month grid. Selecting a date in the month keeps the grid visible. Mobile schedule refresh lives next to the navigation bar. The teacher dialog supports date, start time, student assignment and optional weekly repetition with a fixed one-hour duration.

Booking is the student's default view. Its expandable calendar starts the availability list at the selected date, and later availability is grouped by date. Lessons opens on the current week and groups the student's upcoming lessons under Today and dated sections. Selecting another date brings its group forward after Today. The teacher opens a slot in a modal for the selected date. Timeline rows lead with the start and end times. Calendar and modal animations honor reduced motion. The student's subscription view includes lesson history and cancellation badges.

## Previous pink redesign

The existing workspace has Schedule, Upcoming lessons and Students, plus access and invitation states. Schedule includes publishing, booking and cancellation. Students includes invitations, roster editing and credit management. Students can see their own credit activity in Lessons. An audit found English copy and English server errors exposed directly in forms, a violet brand palette, and Telegram integration that only read the light or dark setting.

The redesign starts with Schedule and its navigation and applies the same components to access, lessons, invitations, roster, and credits. Neutral surfaces, system sans-serif with Cyrillic support, quiet dividers, and pink `#FFCDE6` distinguish the selected destination and brand mark. Navigation uses a fixed bottom dock below 768px, a compact header on tablets, and a side rail from 1024px. Links keep their query destinations and role restrictions. Dates, messages, form validation, and accessible names use Russian.

The brief's emphasis on typography, spacing, and restrained surfaces informed the design direction. [Spline One's design portfolio](https://www.behance.net/spline-one)

The existing Telegram theme event refreshes the app's semantic color tokens. Accept background colors that work with the app's fallback text, then accept foreground colors that achieve 4.5:1 contrast on the selected surfaces. Adopt the Telegram button colors as a pair with the same threshold. The pink active marker uses its own dark foreground. In a browser, system appearance sets the base palette. [Telegram WebApp theme parameters](https://core.telegram.org/bots/webapps#themeparams)

## Previous iteration

The app started with one React entry point and one URL. Signed-out views covered loading, browser access, invitations, expiry and errors. The signed-in page stacked availability, upcoming lessons and, for teachers, invitations. Forms and actions repeated Tailwind classes, and the two schedule lists shared a single heading and loading treatment. Telegram provided the launch payload and ready notification. Browser visitors could open the same entry point.

Use one foundation for spacing, type, color and controls. Split the three existing areas into query-addressable views while keeping their component state mounted. Redesign the lists, forms and feedback states. Verify each role at narrow and wide widths, including Telegram theme, viewport and keyboard behavior.

| Role | Views |
| --- | --- |
| Teacher | Schedule, Lessons, Students |
| Student | Schedule, Lessons |
| Signed out | Access and invitation states |

Schedule is the default view. Query links preserve browser Back and Forward, leave Telegram's launch fragment intact, and work under the existing production static server. Active links use `aria-current`, a visible marker and a stronger label. Mobile uses a fixed dock. Tablet and desktop use navigation in the page header.

## Foundations and components

The lesson calendar uses semantic tokens for the selected date, lessons, availability, and actions awaiting a reply. A bar marks a lesson, a small square marks availability, and an outlined circle marks an incoming reschedule request or offer on the original lesson date. The legend and accessible date labels name each marker. The week strip expands to a month, and the upcoming list separates dates and leads each lesson with its time. Calendar entries use the viewer's local time zone. [Apple Calendar views](https://support.apple.com/en-asia/guide/iphone/iphfd1054569/ios) · [Scheduled reminders in Apple Calendar](https://support.apple.com/en-lamr/guide/iphone/iph14f1d32a5/ios)

- Warm neutral surfaces, aubergine text and muted violet actions. Dark mode follows Telegram when present, with the operating system preference as the fallback.
- System typography with a display serif for page titles, a compact scale for headings and labels, and tabular numerals for the schedule.
- A 4 px spacing scale, 44 px minimum controls, 1 px borders, consistent corners and 20 px line icons. Shadows are reserved for elevated surfaces.
- Shared Button, IconButton, Field, Badge, Panel, Notice, EmptyState, LoadingState and Icon components. Forms preserve native input semantics. Booking and cancellation confirmations stay inline so the lesson remains visible.
- Native input styles cover text fields, textarea, select, checkbox, radio and switch patterns. The UI uses only the controls its current flows need. Dropdowns, dialogs, sheets, and tooltips can use the same foundations when a workflow calls for them.

Visual references were used for layout rhythm and component consistency. [Memorisely](https://www.memorisely.com/) · [123done Universal Design System](https://123d.one/design-system)
