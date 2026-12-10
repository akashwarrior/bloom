# Interface craft

Adapted from Jakub Krehel's skills (https://jakub.kr/skills: Better Layout, Better Typography, Better Writing, Better Colors, Better UI, Make Interfaces Feel Better) and Emil Kowalski's design engineering skills (https://aiforui.dev/skills).

On a new build, DESIGN.md's System section is the source of every size, weight, gap, border and radius. On a focused edit, keep the existing system. The same detail done two ways on one site is a defect.

## Layout

- Group with space first, a filled shape second, lines last. The space between groups is at least twice the space inside one. Never pair a separator with a gap that already did the job.
- Put everything on a small set of shared edges: one content width, one gutter, the same inner padding in matching components.
- Order by importance: the most important content sits first and largest; in a row, what identifies the item leads and metadata and actions trail. Secondary detail goes on the deeper page, behind a disclosure, or is left out.
- One primary action per view, filled; other actions are quieter and few. More than three secondary actions in one view is too many.
- Give sections different amounts of room. A page where every section has the same height, padding and component reads as a list, not a design.
- Backgrounds and media may run to the viewport edges. Keep text and controls inside the gutter. Reserve the planned crop with image dimensions or a sized frame so the composition holds while media loads.
- Keep the expanded layout until it stops fitting, then reflow. Use `minmax(0, 1fr)` grid tracks and `min-width: 0` on flex children, `min-height` instead of a fixed height on anything holding text, and `100dvh` instead of `100vh`.

## Typography

- Use only the roles in the type scale. Emphasis inside a role is one weight step, never a new size. Bold is for headings and the few words that need it: body text, navigation links and metadata are set at the body weight.
- Text that wraps to three lines or more needs a line height of at least 1.4.
- Cap running text at 60 to 75 characters a line. Use `text-wrap: balance` on headings and short descriptions and `text-wrap: pretty` on paragraphs. Let long names and labels wrap at narrow widths. Keep short badges on one line where they fit.
- Write copy in natural case and set case in CSS. Use `tabular-nums` on prices, times and counts that line up. Use typographic quotes, dashes and ellipses.
- Keep headings as real text with ordinary spaces between words; decoration applied to letters must not change what the text says.

## Colour

- Follow the balance of grounds and accents in DESIGN.md. Use each named colour for its assigned job. In charts, use direct labels or distinct marks alongside colour to tell series apart.
- Fill exactly one action per view with the primary colour, on the button's background. Several coloured grounds are fine when each marks a different section.
- Check text against the surface it actually sits on, including images. Keep text off busy photographs and gradients, or give it a quiet area or a scrim.

## Surfaces and details

- Nested rounded shapes are concentric: outer radius equals inner radius plus the padding between them.
- Use borders for structure at the system's border width. When the direction calls for a shadow, consider a tight contact shadow with a softer ambient layer. Use the theme's colours to tune the edge to its ground.
- Use one icon set in `currentColor` and match its stroke to the text beside it. Align the visible shapes in icon, mark and text pairings. Make a small optical adjustment when equal boxes look misaligned.
- Every control has hover, focus-visible, pressed and disabled states. Hover styling applies only where a pointer can hover. Touch targets are at least 44px.

## Writing

- Plain words a tired reader gets on the first pass. Cut every word that does no work. One name for each thing across the site.
- Headings name what the section holds. Buttons start with a verb and name the action ("Get tickets", "Send enquiry"). Links say where they lead; never "Click here" or a bare "Learn more".
- One capitalization policy for each kind of element; sentence case unless the identity sets another.
- Errors say how to fix the problem, beside the field. Empty and filtered states say what the place is and offer one way forward.
- Nothing addressed to the site's owner or its developers appears on a page: no notes about demos, placeholders, files or what production will do.

## Motion

- Before animating anything, name what it is for: feedback, showing where something came from or went, making a state change legible, softening an abrupt change, or explaining how something works. "It looks good" is not a purpose. Sometimes the best animation is none.
- Things a visitor triggers often get no animation or a very short one. An entrance on every section and a hover lift on every card are the defaults to leave out.
- Entering and exiting use ease-out; movement on screen uses ease-in-out; constant motion such as a ticker is linear. Never ease-in. Interface transitions stay under 300ms; explanatory motion can be longer.
- Animate `transform` and `opacity` only, and name the properties in `transition`, never `all`. Use CSS transitions for anything that can be retriggered.
- Dragging captures the pointer, follows velocity so a quick flick is enough, and eases against its limits instead of stopping dead. Motion is never the only signal of a change.

For a private application with no public landing page requested, open directly on sign-in, with account creation and recovery beside it. Once signed in, bring the user's real workspace, search and primary records to the front. During verification, sign in through the real controls and inspect the signed-in screen as well.
