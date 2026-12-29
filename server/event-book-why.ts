import type { EventBookContent, EventBookPage } from "@shared/event-book";

/** Starting content for the separate "Why Nashoba" page. Added once to the draft. */
const whyPages: EventBookPage[] = [
  {
    "id": "why-cover",
    "kind": "cover",
    "photo": {
      "image": "sunset",
      "alt": "Bride and groom walking hand in hand across the lawn at sunset"
    },
    "script": "Nashoba Valley Winery",
    "title": "Why Nashoba?",
    "text": "Wine, beer and spirits, all made on one family farm overlooking the town of Bolton.",
    "site": "why"
  },
  {
    "id": "why-farm-photo",
    "kind": "photo",
    "photo": {
      "image": "vineschurch",
      "alt": "Rows of vines with fall hills and Bolton’s white steeple beyond"
    },
    "caption": "Our vines, with Bolton beyond",
    "site": "why"
  },
  {
    "id": "why-farm",
    "chapter": "The farm",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "A family farm above the town of Bolton"
      },
      {
        "type": "text",
        "text": "Nashoba is a family-owned working farm, with 50 acres of orchards, vineyards and ponds on a hilltop. We have been making wine here in New England since 1978."
      },
      {
        "type": "text",
        "text": "We plant it, pick it, make it and pour it. When you celebrate here, you’re our guests on the farm."
      }
    ],
    "site": "why"
  },
  {
    "id": "why-glass-photo",
    "kind": "photo",
    "photo": {
      "image": "toast",
      "alt": "Glasses poured and waiting for a toast in the Pavilion"
    },
    "caption": "Poured and ready for the toast",
    "site": "why"
  },
  {
    "id": "why-glass",
    "chapter": "What we make",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "Wine, beer and spirits, made on one property"
      },
      {
        "type": "text",
        "text": "There are only a few places in the United States where you can taste all three where they’re made. This is one of them."
      },
      {
        "type": "section",
        "heading": "The winery",
        "text": "Wines from our own grapes, and fruit wines from New England orchards."
      },
      {
        "type": "section",
        "heading": "The brewery",
        "text": "Bolton Beer Works beers and our own hard ciders."
      },
      {
        "type": "section",
        "heading": "The distillery",
        "text": "Spirits from our own copper stills."
      },
      {
        "type": "photos",
        "photos": [
          {
            "image": "barrels",
            "alt": "Oak barrels in the wine cellar"
          },
          {
            "image": "taps",
            "alt": "A Nashoba growler in front of the beer taps"
          },
          {
            "image": "still",
            "alt": "The copper stills in the distillery"
          }
        ]
      }
    ],
    "site": "why"
  },
  {
    "id": "why-day-photo",
    "kind": "photo",
    "photo": {
      "image": "aerial",
      "alt": "The winery, patio and ponds from above"
    },
    "caption": "The farm from above",
    "site": "why"
  },
  {
    "id": "why-day",
    "chapter": "The day",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "Everything in one place"
      },
      {
        "type": "text",
        "text": "Your guests can spend the whole day here and never move the car."
      },
      {
        "type": "list",
        "items": [
          "Orchards and vineyards to walk",
          "Wine, beer and spirits to taste",
          "Lunch or dinner at J’s Restaurant",
          "Live music on weekends",
          "Five places for weddings and Private Functions",
          "Views over Bolton and the hills beyond"
        ]
      }
    ],
    "site": "why"
  },
  {
    "id": "why-vows-photo",
    "kind": "photo",
    "photo": {
      "image": "arborceremony",
      "alt": "A fall ceremony under the white arbor, with Bolton’s steeple beyond"
    },
    "caption": "Photo: Samantha Melanson",
    "site": "why"
  },
  {
    "id": "why-vows",
    "chapter": "The ceremony",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "Say your vows with the valley behind you"
      },
      {
        "type": "text",
        "text": "Picture a white arbor, flowers on wine barrels and your guests on wooden benches in the grass."
      },
      {
        "type": "text",
        "text": "Beyond you are the hills and Bolton’s white steeple. In October, the trees do the decorating."
      }
    ],
    "site": "why"
  },
  {
    "id": "why-awards",
    "chapter": "Awards",
    "sparkle": true,
    "kind": "text",
    "theme": "wine",
    "align": "top",
    "blocks": [
      {
        "type": "heading",
        "text": "Others have noticed"
      },
      {
        "type": "stats",
        "sideBySide": true,
        "items": [
          {
            "value": "No. 3",
            "label": "best winery restaurant in America: J’s, USA Today 10Best Readers’ Choice, 2024"
          },
          {
            "value": "100+",
            "label": "national and international medals"
          },
          {
            "value": "4.9 of 5",
            "label": "on WeddingWire, from 24 reviews, with 98% recommending us"
          },
          {
            "value": "5 of 5",
            "label": "on The Knot, from 13 reviews"
          }
        ]
      },
      {
        "type": "quote",
        "text": "Everyone raved about the food and wine…",
        "by": "Stephanie, WeddingWire, 2011"
      },
      {
        "type": "note",
        "text": "Ratings as shown in December 2026."
      }
    ],
    "site": "why"
  },
  {
    "id": "why-table-photo",
    "kind": "photo",
    "photo": {
      "image": "jscandle",
      "alt": "J’s Restaurant set by candlelight for a wedding"
    },
    "caption": "J’s Restaurant, set for a wedding",
    "site": "why"
  },
  {
    "id": "why-table",
    "chapter": "The table",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "A kitchen worth the trip on its own"
      },
      {
        "type": "text",
        "text": "J’s has served farm-to-table food in a restored 1923 farmhouse since 1998, with produce and herbs grown here on the farm."
      },
      {
        "type": "text",
        "text": "USA Today’s 10Best Readers’ Choice Awards ranked it No. 3 among America’s winery restaurants in 2024, after top 10 finishes in 2017 and 2019. Zagat, Yankee Magazine and The Boston Globe have recognized it too."
      }
    ],
    "site": "why"
  },
  {
    "id": "why-places-photo",
    "kind": "photo",
    "photo": {
      "image": "pavilion80",
      "alt": "The Pavilion set for 80 guests, with room to dance"
    },
    "caption": "The Pavilion, set for 80 with room to dance",
    "site": "why"
  },
  {
    "id": "why-places",
    "chapter": "The places",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "A place that fits your group"
      },
      {
        "type": "text",
        "text": "Weddings, showers, birthdays, rehearsal dinners and company events each have a natural home here."
      },
      {
        "type": "table",
        "head": [
          "Place",
          "Guests"
        ],
        "rows": [
          [
            "The Pavilion",
            "Up to 120"
          ],
          [
            "J’s Restaurant",
            "Up to 52"
          ],
          [
            "The winery patio",
            "Up to 35"
          ],
          [
            "The Distillery",
            "Up to 30"
          ],
          [
            "The Terrace Bar",
            "Up to 30"
          ]
        ]
      }
    ],
    "site": "why"
  },
  {
    "id": "why-seasons-photo",
    "kind": "photo",
    "photo": {
      "image": "fallmaples",
      "alt": "Maples in full fall color above the winery roofs"
    },
    "caption": "Fall color above the winery",
    "site": "why"
  },
  {
    "id": "why-seasons",
    "chapter": "The seasons",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "Beautiful in every season"
      },
      {
        "type": "section",
        "heading": "Spring",
        "text": "Apple blossoms across the orchard."
      },
      {
        "type": "section",
        "heading": "Summer",
        "text": "Green vines and long evenings outdoors."
      },
      {
        "type": "section",
        "heading": "Fall",
        "text": "Harvest in the vineyard and maples in full color."
      },
      {
        "type": "section",
        "heading": "Winter",
        "text": "A lit fireplace at J’s."
      }
    ],
    "site": "why"
  },
  {
    "id": "why-details-photo",
    "kind": "photo",
    "photo": {
      "image": "cupcakes",
      "alt": "A cupcake tower dressed with autumn leaves"
    },
    "caption": "A cupcake tower for a fall wedding",
    "site": "why"
  },
  {
    "id": "why-details",
    "chapter": "The details",
    "kind": "text",
    "theme": "paper",
    "align": "middle",
    "blocks": [
      {
        "type": "heading",
        "text": "Small things guests remember"
      },
      {
        "type": "list",
        "items": [
          "Wine bottles with your own label",
          "Cider donuts before the last dance",
          "A keepsake wine glass at winery patio and Distillery lunches",
          "New restrooms finished like a fine hotel’s"
        ]
      },
      {
        "type": "photos",
        "photos": [
          {
            "image": "sink",
            "alt": "Granite vanity and framed mirror in the new restrooms"
          },
          {
            "image": "stalls",
            "alt": "Private stall with stone tile"
          }
        ]
      }
    ],
    "site": "why"
  },
  {
    "id": "why-contact",
    "chapter": "Contact",
    "kind": "text",
    "theme": "wine",
    "align": "top",
    "blocks": [
      {
        "type": "script",
        "text": "Come see for yourself"
      },
      {
        "type": "heading",
        "text": "Walk the farm and taste the wine"
      },
      {
        "type": "text",
        "text": "Tell us what you’re planning, and we’ll help you find the right place and date."
      },
      {
        "type": "contact",
        "email": "support@nashobawinery.com",
        "address": "100 Wattaquadock Hill Road\nBolton, MA 01740"
      }
    ],
    "site": "why"
  }
];

export const hasWhy = (book: EventBookContent) => book.pages.some((p) => p.site === "why");

/** Adds the Why Nashoba pages when they are missing: from `from` when it has them, otherwise the starting ones. */
export function withWhy(book: EventBookContent, from?: EventBookContent): EventBookContent {
  if (hasWhy(book)) return book;
  const pages = from && hasWhy(from) ? from.pages.filter((p) => p.site === "why") : whyPages;
  return { ...book, pages: [...book.pages, ...pages] };
}
