---
name: Obsidian Command
colors:
  surface: '#131313'
  surface-dim: '#131313'
  surface-bright: '#393939'
  surface-container-lowest: '#0e0e0e'
  surface-container-low: '#1b1b1b'
  surface-container: '#1f1f1f'
  surface-container-high: '#2a2a2a'
  surface-container-highest: '#353535'
  on-surface: '#e2e2e2'
  on-surface-variant: '#ebbbb4'
  inverse-surface: '#e2e2e2'
  inverse-on-surface: '#303030'
  outline: '#b18780'
  outline-variant: '#603e39'
  surface-tint: '#ffb4a8'
  primary: '#ffb4a8'
  on-primary: '#690100'
  primary-container: '#ff5540'
  on-primary-container: '#5c0000'
  inverse-primary: '#c00100'
  secondary: '#c8c6c5'
  on-secondary: '#313030'
  secondary-container: '#474746'
  on-secondary-container: '#b7b5b4'
  tertiary: '#c8c6c6'
  on-tertiary: '#303030'
  tertiary-container: '#919090'
  on-tertiary-container: '#292a2a'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#ffdad4'
  primary-fixed-dim: '#ffb4a8'
  on-primary-fixed: '#410000'
  on-primary-fixed-variant: '#930100'
  secondary-fixed: '#e5e2e1'
  secondary-fixed-dim: '#c8c6c5'
  on-secondary-fixed: '#1c1b1b'
  on-secondary-fixed-variant: '#474746'
  tertiary-fixed: '#e4e2e1'
  tertiary-fixed-dim: '#c8c6c6'
  on-tertiary-fixed: '#1b1c1c'
  on-tertiary-fixed-variant: '#474747'
  background: '#131313'
  on-background: '#e2e2e2'
  surface-variant: '#353535'
typography:
  display-lg:
    fontFamily: Geist
    fontSize: 48px
    fontWeight: '800'
    lineHeight: 56px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Geist
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.01em
  headline-lg-mobile:
    fontFamily: Geist
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
  body-md:
    fontFamily: Geist
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  label-sm:
    fontFamily: Space Mono
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.1em
  code-md:
    fontFamily: Space Mono
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
spacing:
  unit: 4px
  gutter: 24px
  margin: 32px
  container-max: 1280px
---

## Brand & Style

This design system embodies the calculated power and imposing presence of the Galactic Empire. It is defined by a "Sith Minimalism" aesthetic—an uncompromising focus on function, authority, and high-contrast precision. The target audience is power users who demand high-density information environments that feel both high-tech and intimidatingly efficient.

The interface moves away from soft humanism toward a disciplined, architectural structure. It utilizes pure black voids, sharp crimson accents that simulate the glow of light-technology, and atmospheric depth created through subtle variations in dark values rather than traditional light sources. The emotional response is one of focus, dominance, and unyielding order.

## Colors

The palette is strictly limited to the "Obsidian" spectrum. There is no light mode.

- **Primary (Sith Red):** #FF0000. Used exclusively for high-priority actions, critical status indicators, and active "glowing" states. It represents the lightsaber's blade—lethal and precise.
- **Background (The Void):** #000000. All base surfaces are pure black to maximize OLED contrast and depth.
- **Surface (Command Center):** #1A1A1A and #262626. Used for cards, panels, and modals to create a sense of mechanical layering.
- **Text:** White (#FFFFFF) for primary headlines and Light Gray (#A3A3A3) for secondary content to maintain a high-contrast, legible hierarchy.

## Typography

The typography system relies on **Geist** for its technical, Swiss-inspired precision and **Space Mono** for a utilitarian, "readout" aesthetic. 

- **Headlines:** Set in Geist with heavy weights and tight tracking to evoke a sense of authoritative weight.
- **Body:** Focused on high legibility against black backgrounds. Line heights are generous to prevent text from feeling cramped.
- **Labels/Data:** All-caps Space Mono is used for metadata, system status, and technical readouts, mimicking imperial terminal displays.

## Layout & Spacing

The design system utilizes a **rigid 12-column grid** on desktop and a **4-column grid** on mobile. Spacing is strictly mathematical, built on a 4px baseline unit.

- **Rhythm:** Elements are aligned to a hard grid. Layouts should favor symmetry and "monolithic" blocks of content.
- **Density:** High information density is encouraged. Negative space is used strategically to separate distinct systems rather than for aesthetic "air."
- **Breakpoints:** 
    - Mobile: 0px - 599px (Margins: 16px)
    - Tablet: 600px - 1023px (Margins: 24px)
    - Desktop: 1024px+ (Margins: 32px)

## Elevation & Depth

This system rejects soft shadows in favor of **Tonal Layering** and **Luminescent Highlights**.

- **Z-Axis:** Depth is communicated by increasing the brightness of the gray surface. The further "forward" an element is, the lighter its gray hex value (ranging from #000000 to #262626).
- **Outlines:** High-priority containers use a 1px solid border in #404040. 
- **Glow Effect:** Active components do not use shadows; they use a red outer glow (`box-shadow: 0 0 12px rgba(255, 0, 0, 0.4)`) to simulate the emission of light from a console or blade.

## Shapes

The shape language is **Sharp (0)**. There are no rounded corners in this design system. 

Every button, input, card, and modal must have 0px border-radius. This reinforces the architectural, aggressive nature of the brand. Beveled corners (45-degree cuts) may be used sparingly for specialized "Data Pad" style UI elements to add a technical, military aesthetic.

## Components

- **Buttons:** Primary buttons are solid #FF0000 with white text. Secondary buttons are outlined in #FFFFFF with no fill. Interaction states involve a brightness increase on hover.
- **Inputs:** Fields are pure black with a 1px #404040 border. Upon focus, the border turns #FF0000 with a subtle red glow. Text entry is white.
- **Chips/Status:** Status indicators use a "monolith" style—solid blocks of color with Space Mono text.
- **Lists:** Items are separated by thin #1A1A1A dividers. Hover states use a #0A0A0A highlight.
- **Cards:** No shadows. Cards are defined by a slightly lighter background (#121212) than the page background, or a subtle border.
- **Data Visualizations:** Graphs and charts must use #FF0000 as the primary data point, with desaturated grays for secondary data.