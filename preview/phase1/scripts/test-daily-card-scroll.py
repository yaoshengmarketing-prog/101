"""Run against the repo served on port 18766, or pass its server origin."""

import sys

from playwright.sync_api import sync_playwright


def swipe_up(page, touch):
    touch.send("Input.dispatchTouchEvent", {
        "type": "touchStart", "touchPoints": [{"x": 195, "y": 560}],
    })
    for step in range(1, 13):
        touch.send("Input.dispatchTouchEvent", {
            "type": "touchMove", "touchPoints": [{"x": 195, "y": 560 - 30 * step}],
        })
        page.wait_for_timeout(16)
    touch.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


def open_card(page, url):
    page.goto(url)
    page.locator("#daily-card[aria-busy=false] .export-row").first.wait_for()


def main(origin):
    url = f"{origin.rstrip('/')}/preview/phase1/card/daily-card.html"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        device = playwright.devices["iPhone 13"]
        for width in (390, 360):
            with browser.new_context(**{**device, "viewport": {"width": width, "height": 664}}) as context:
                page = context.new_page()
                open_card(page, url)
                layout = page.evaluate("""() => ({
                    viewportWidth: innerWidth, width: document.scrollingElement.scrollWidth,
                    viewportHeight: innerHeight, height: document.scrollingElement.scrollHeight,
                })""")
                assert layout["viewportWidth"] == width and layout["width"] == width, layout
                assert layout["height"] > layout["viewportHeight"] == 664, layout

                if width == 390:
                    touch = context.new_cdp_session(page)
                    swipe_up(page, touch)
                    page.wait_for_function("scrollY > 0")
                    page.wait_for_timeout(800)  # Let swipe momentum settle.
                    after_swipe = page.evaluate("scrollY")
                    page.wait_for_timeout(10_000)
                    after_wait = page.evaluate("scrollY")
                    assert after_swipe > 0 and after_wait >= after_swipe, (after_swipe, after_wait)
                    print(f"390px touch scrollY after swipe: {after_swipe}, 10 seconds later: {after_wait}")

                gap = page.evaluate("""() => {
                    window.scrollTo({top: document.scrollingElement.scrollHeight, behavior: 'instant'});
                    return document.querySelector('.card-page-nav').getBoundingClientRect().top -
                        document.querySelector('#daily-card').getBoundingClientRect().bottom;
                }""")
                assert gap > 0, (width, gap)
                print(f"{width}px: document {layout['width']} × {layout['height']}, bottom nav gap {gap}px")

        for width, height in ((768, 1024), (1200, 900)):
            page = browser.new_page(viewport={"width": width, "height": height})
            open_card(page, url)
            card = page.locator("#daily-card").bounding_box()
            assert abs(card["width"] - min(width, 1080)) < 1, card
            assert abs(card["height"] - min(width, 1080) * 1350 / 1080) < 1, card
            assert page.evaluate("document.scrollingElement.scrollHeight > innerHeight"), width
            print(f"{width}px: poster {card['width']} × {card['height']}, document scrolls")
            page.close()
        browser.close()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:18766")
