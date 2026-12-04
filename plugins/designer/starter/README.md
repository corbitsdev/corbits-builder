# Designing in this workspace

`.builder` holds a working one-screen mockup:

- `designs/index.html`: the header bar, hash navigation, the theme toggle and a script that opens dialogs, toasts and the phone menu.
- `designs/screens/home.html`: the first screen. It and any other `designs/screens/<name>.html` files are spliced into `<main class="app-main">`.
- `designs/styles.css`: the design theme this design starts from. It has the kit's token names set to the theme's values, a class for every kit component, a small layout layer, and a shell whose navigation becomes a sidebar at four or more links and a drawer under 768px.
- `DESIGN.md`: the template whoever builds the design works from.

Only what is in `.builder` is filed with the design, not this README.

The finished mockup works offline from these files: styles in `styles.css`, the one script inline, type from fonts every device has, images as inline SVG or CSS shapes, icons as inline lucide SVG. It fits every width from 360px to 1280px in light and dark, and passes check_design.
