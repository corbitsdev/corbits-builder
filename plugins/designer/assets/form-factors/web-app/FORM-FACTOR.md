# Web app

A page in a browser, used on a computer and on a phone. One screen serves both widths. Traits: pointer fine on a computer and coarse on a phone, hover on a computer only, display-mode browser.

## Layout

- Keep a clear hierarchy from 390px to 1280px, with no clipped text or sideways scroll. Wide tables scroll inside their own container.
- Keep main navigation to the top-level sections, clear of the content it sits above or beside.

## Check

the riskiest screen at phone width

## Starting files

- Each screen's section goes inside `<main class="app-main">` in index.html. The header navigation links the top-level screens as `<a href="#/name">`.
- styles.css holds the kit's component rules. Add this product's rules at its end.
