import type { EventBookContent } from "@shared/event-book";

/** Starting content for the event book. Loaded once, as an unpublished draft, when the table is empty. */
export const eventBookSeed: EventBookContent = {
  "title": "Celebrate at Nashoba",
  "pages": [
    {
      "id": "cover",
      "kind": "cover",
      "photo": {
        "image": "set1",
        "alt": "The Pavilion set for a wedding"
      },
      "script": "Nashoba Valley Winery",
      "title": "Celebrate at the winery",
      "text": "Weddings and Private Functions in five places on our farm"
    },
    {
      "id": "blossom-couple",
      "kind": "photo",
      "photo": {
        "image": "sunset",
        "alt": "Bride and groom walking hand in hand across the lawn at sunset"
      },
      "caption": "Your day, all the way to sunset"
    },
    {
      "id": "estate",
      "chapter": "Estate",
      "kind": "text",
      "theme": "wine",
      "align": "middle",
      "blocks": [
        {
          "type": "heading",
          "text": "Grown here. Made here. Poured here."
        },
        {
          "type": "text",
          "text": "Your guests arrive to orchards, vineyards and ponds on a Bolton hilltop. Then they taste what the land makes."
        },
        {
          "type": "stats",
          "items": [
            {
              "value": "50 acres",
              "label": "of orchard and vineyard on a family-owned farm"
            },
            {
              "value": "Since 1978",
              "label": "making wine from New England fruit"
            },
            {
              "value": "3 crafts",
              "label": "a winery, a distillery and a brewery"
            }
          ]
        }
      ]
    },
    {
      "id": "vineyard-photo",
      "kind": "photo",
      "photo": {
        "image": "harvestrow",
        "alt": "Rows of vines at harvest with yellow picking bins"
      },
      "caption": "Estate wines begin in our own vineyard"
    },
    {
      "id": "makers",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "What’s in your glass was made here"
        },
        {
          "type": "photos",
          "photos": [
            {
              "image": "barrels",
              "alt": "Oak wine barrels"
            },
            {
              "image": "still",
              "alt": "Copper distilling columns"
            },
            {
              "image": "taps",
              "alt": "Brewery taps and a Nashoba growler"
            }
          ]
        },
        {
          "type": "section",
          "heading": "The winery",
          "text": "Estate wines from our vines, rested in oak."
        },
        {
          "type": "section",
          "heading": "The distillery",
          "text": "Copper stills turn fruit into Nashoba spirits for your cocktails."
        },
        {
          "type": "section",
          "heading": "The brewery",
          "text": "Fresh beer, a short walk from tap to table."
        }
      ]
    },
    {
      "id": "fall-photo",
      "kind": "photo",
      "photo": {
        "image": "fallvines",
        "alt": "Vineyard rows leading to bright fall maples under a blue sky"
      },
      "caption": "Our vineyard in the fall"
    },
    {
      "id": "seasons",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "In every season"
        },
        {
          "type": "photos",
          "photos": [
            {
              "image": "blossom",
              "alt": "Apple blossoms over the picnic lawn"
            }
          ]
        },
        {
          "type": "section",
          "heading": "Spring",
          "text": "Apple trees bloom around the lawn and the pond.",
          "small": true
        },
        {
          "type": "photos",
          "photos": [
            {
              "image": "vineschurch",
              "alt": "Nashoba vines with the hills and a white church steeple behind"
            }
          ]
        },
        {
          "type": "section",
          "heading": "Fall",
          "text": "Harvest is under way and the hills across Bolton turn gold and red.",
          "small": true
        }
      ]
    },
    {
      "id": "farm-photos",
      "kind": "two-photos",
      "photos": [
        {
          "image": "garden",
          "alt": "Garden with flowers and pumpkins outside J’s Restaurant"
        },
        {
          "image": "dish",
          "alt": "Grilled chop with carrots"
        }
      ]
    },
    {
      "id": "farm-to-table",
      "chapter": "Farm to table",
      "kind": "text",
      "theme": "paper",
      "align": "middle",
      "blocks": [
        {
          "type": "heading",
          "text": "True farm to table"
        },
        {
          "type": "text",
          "text": "Your event is catered by our own kitchen, on the farm, with estate wines to match."
        },
        {
          "type": "text",
          "text": "J’s Restaurant has served farm-to-table food here since 1998, with ingredients from our farm and local growers."
        },
        {
          "type": "stats",
          "items": [
            {
              "value": "No. 3",
              "label": "best winery restaurant in America, 2024"
            }
          ]
        }
      ]
    },
    {
      "id": "places-photo",
      "kind": "photo",
      "photo": {
        "image": "aerial",
        "alt": "The winery, lawns and vineyard from above"
      },
      "caption": "One farm, five places to celebrate"
    },
    {
      "id": "places-and-prices",
      "chapter": "Places and prices",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Choose your place"
        },
        {
          "type": "text",
          "text": "Each place has its own price. Here they are side by side."
        },
        {
          "type": "table",
          "head": [
            "Place and guests",
            "Rental",
            "Food and drink"
          ],
          "rows": [
            [
              "The Pavilion, weekdays, up to 120",
              "$750–$2,250",
              "No minimum"
            ],
            [
              "The Pavilion, weekend section, 15–35",
              "$600–$750",
              "No minimum"
            ],
            [
              "The Pavilion, weekend buyout, up to 120",
              "$3,250–$3,750",
              "$2,000–$2,500 minimum"
            ],
            [
              "J’s Restaurant, up to 52",
              "$1,250–$2,000",
              "$1,500–$3,500 food minimum"
            ],
            [
              "The winery patio, up to 35",
              "$450",
              "Lunch $50 a person"
            ],
            [
              "The Distillery, up to 30",
              "$300",
              "Lunch $45 a person"
            ],
            [
              "The Terrace Bar, up to 30",
              "$100",
              "Tasting $30 a person"
            ]
          ]
        },
        {
          "type": "note",
          "text": "Pavilion prices are for 2027. Prices for J’s, the patio and the Terrace Bar are for 2026, and Distillery prices are to be confirmed. Taxes and gratuity are extra. Details for each place follow."
        }
      ]
    },
    {
      "id": "pavilion-photo",
      "kind": "photo",
      "photo": {
        "image": "set2",
        "alt": "The Pavilion with round tables and an open floor"
      },
      "caption": "Dinner under the arches, dancing until the end"
    },
    {
      "id": "pavilion",
      "chapter": "Pavilion",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "The Pavilion"
        },
        {
          "type": "text",
          "text": "Arched timber beams, cedar shingles and tall windows, for up to 120 guests."
        },
        {
          "type": "text",
          "text": "Exclusive rentals include the front patio, tables, chairs, bar service and one hour of setup."
        },
        {
          "type": "subheading",
          "text": "New luxury restrooms"
        },
        {
          "type": "photos",
          "photos": [
            {
              "image": "sink",
              "alt": "Granite vanity and framed mirror"
            },
            {
              "image": "stalls",
              "alt": "Private stall with stone tile"
            }
          ]
        },
        {
          "type": "text",
          "text": "Granite vanities, stone tile and framed mirrors, finished like a fine hotel’s."
        }
      ]
    },
    {
      "id": "pavilion-weekdays",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Pavilion weekdays"
        },
        {
          "type": "text",
          "text": "Wednesday–Friday, the whole Pavilion, with no food or beverage minimum."
        },
        {
          "type": "table",
          "head": [
            "Guests",
            "Afternoon",
            "Evening"
          ],
          "rows": [
            [
              "Up to 40",
              "$750",
              "$1,250"
            ],
            [
              "41–80",
              "$1,250",
              "$1,750"
            ],
            [
              "81–120",
              "$1,750",
              "$2,250"
            ]
          ]
        },
        {
          "type": "section",
          "heading": "Afternoon, 3 hours",
          "text": "Start 11:30 AM–2:00 PM, finish by 5:00 PM. Extra time $250 an hour, subject to availability.",
          "small": true
        },
        {
          "type": "section",
          "heading": "Evening, 4 hours",
          "text": "Start 5:00–6:00 PM, finish by 10:00 PM unless otherwise approved. Extra time $350 an hour, subject to approval.",
          "small": true
        },
        {
          "type": "text",
          "text": "Monday or Tuesday? Ask us about a special request.",
          "small": true
        },
        {
          "type": "note",
          "text": "Before applicable taxes and gratuity."
        }
      ]
    },
    {
      "id": "pavilion-weekends",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Pavilion weekends"
        },
        {
          "type": "section",
          "heading": "Your own section, Saturday or Sunday",
          "text": "Afternoons, while the winery is open. Three hours, plus one for setup. No minimum. Extra time $150 an hour.",
          "small": true
        },
        {
          "type": "table",
          "head": [
            "Guests",
            "Rental"
          ],
          "rows": [
            [
              "15–25",
              "$600"
            ],
            [
              "26–35",
              "$750"
            ]
          ]
        },
        {
          "type": "subheading",
          "text": "The whole Pavilion, up to 120 guests"
        },
        {
          "type": "table",
          "head": [
            "",
            "Rental",
            "Food and drink minimum"
          ],
          "rows": [
            [
              "Afternoon, 3 hours",
              "$3,250",
              "$2,000"
            ],
            [
              "Evening, 4 hours",
              "$3,750",
              "$2,500"
            ]
          ]
        },
        {
          "type": "text",
          "text": "Same start and finish times as weekdays. Extra time $250 an hour afternoons, $350 evenings. Rental, tax and gratuity don’t count toward the minimum.",
          "small": true
        },
        {
          "type": "note",
          "text": "Before applicable taxes and gratuity."
        }
      ]
    },
    {
      "id": "cocktail-party",
      "chapter": "Pavilion menus",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Pavilion cocktail menu"
        },
        {
          "type": "table",
          "head": [
            "From the garden",
            "Dozen"
          ],
          "rows": [
            [
              "Caprese skewers",
              "$30"
            ],
            [
              "Spinach spanakopita",
              "$36"
            ],
            [
              "Raspberry brie phyllo puffs",
              "$36"
            ],
            [
              "White bean and berry compote crostini",
              "$34"
            ],
            [
              "Smith’s artichoke and cheese crostini",
              "$34"
            ]
          ]
        },
        {
          "type": "table",
          "head": [
            "From land and sea",
            "Dozen"
          ],
          "rows": [
            [
              "Steak frites salad spoons",
              "$55"
            ],
            [
              "Applewood bacon-wrapped scallops",
              "$55"
            ],
            [
              "Beef and cilantro empanadas",
              "$36"
            ],
            [
              "Asian chicken skewers",
              "$30"
            ]
          ]
        },
        {
          "type": "text",
          "text": "Typically $15–$25 a person for light appetizers, or $30–$45 for a fuller reception. Ask about J’s seasonal flatbread.",
          "small": true
        },
        {
          "type": "note",
          "text": "Before applicable taxes and gratuity."
        }
      ]
    },
    {
      "id": "displays-and-lunch",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Pavilion displays and lunch"
        },
        {
          "type": "photos",
          "photos": [
            {
              "image": "charcuterie",
              "alt": "Charcuterie board with fruit and cheese"
            }
          ]
        },
        {
          "type": "section",
          "heading": "Stationary displays",
          "text": "Smith’s cheese board, charcuterie, Mediterranean mezze, baked brie, shrimp cocktail or a raw oyster bar. Priced as at J’s; ask for the list.",
          "small": true
        },
        {
          "type": "section",
          "heading": "Sandwich lunch, $50 a person",
          "text": "Cheese board and crackers, then a turkey club, Shibby Italian, hummus vegetable ciabatta, country chicken salad wrap or Caesar salad, with chips. A cupcake or gluten-free brownie to finish.",
          "small": true
        },
        {
          "type": "note",
          "text": "Before applicable taxes and gratuity."
        }
      ]
    },
    {
      "id": "buffet",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Pavilion buffet, $65 a person"
        },
        {
          "type": "section",
          "heading": "Choose three entrées",
          "text": "**Angus beef sirloin**, Merlot demi-glace, mashed Yukon potatoes\n**Pork loin pernil**, saffron rice pilaf, dark kidney beans\n**J’s BBQ Statler chicken**, macaroni and cheese\n**Salmon piccata**, lemon caper beurre blanc, wild rice pilaf\n**Jambalaya**, chicken, andouille, shrimp, rice, Creole spices\n**Braised short rib**, tomato and Renaissance wine sauce, garlic smashed potatoes\n**Chickpea and squash chili**, vegan, saffron rice",
          "small": true
        },
        {
          "type": "columns",
          "items": [
            {
              "heading": "Two salads",
              "text": "Mixed greens\nCaesar\nRich’s Famous Broccoli\nJ’s seasonal"
            },
            {
              "heading": "Two vegetables",
              "text": "Citrus braised collards\nGrilled asparagus\nRoasted broccoli\nGarlicky green beans"
            }
          ]
        },
        {
          "type": "section",
          "heading": "Dessert",
          "text": "Assorted cookies, cupcakes and brownies",
          "small": true
        },
        {
          "type": "note",
          "text": "Before applicable taxes and gratuity."
        }
      ]
    },
    {
      "id": "plated-dinner",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Pavilion plated dinner"
        },
        {
          "type": "text",
          "text": "Mixed green salad, entrée and dessert, for exclusive buyouts."
        },
        {
          "type": "table",
          "head": [
            "Entrée",
            "Per person"
          ],
          "rows": [
            [
              "Curry chickpea tikka masala",
              "$65"
            ],
            [
              "Pan-seared Statler chicken",
              "$70"
            ],
            [
              "Pistachio-crusted salmon",
              "$75"
            ],
            [
              "Seared Hudson Valley duck",
              "$80"
            ],
            [
              "Grilled Black Angus beef tenderloin",
              "$90"
            ]
          ]
        },
        {
          "type": "section",
          "heading": "Dessert",
          "text": "Chocolate bomba mousse, gluten-free cheesecake with wine-macerated berries, or Italian citrus olive oil cake",
          "small": true
        },
        {
          "type": "section",
          "heading": "The bar",
          "text": "Open bar charged on consumption, a cash bar, or drink tickets at $10 each. All with wine, beer and spirits made here.",
          "small": true
        },
        {
          "type": "note",
          "text": "Before applicable taxes and gratuity."
        }
      ]
    },
    {
      "id": "bottles-photo",
      "kind": "photo",
      "photo": {
        "image": "bottles",
        "alt": "Nashoba Maiden’s Blush and Chardonnay bottles"
      },
      "caption": "Make it unmistakably Nashoba"
    },
    {
      "id": "extras-and-examples",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "Little extras, big memories"
        },
        {
          "type": "text",
          "text": "Ask us to price any of these for your event."
        },
        {
          "type": "list",
          "items": [
            "A welcome tasting of estate wines",
            "A wine chosen for each course",
            "A signature cocktail with Nashoba spirits",
            "A growler station from the brewery",
            "A winery tour for early arrivals",
            "Custom-label bottles to take home"
          ]
        },
        {
          "type": "subheading",
          "text": "What a typical Pavilion event costs"
        },
        {
          "type": "table",
          "head": [
            "Rental and food",
            "Total"
          ],
          "rows": [
            [
              "Weekday lunch, 40 guests",
              "$2,750"
            ],
            [
              "Weekday reception, 60 guests",
              "$3,850"
            ],
            [
              "Sunday shower, 30 guests",
              "$2,250"
            ],
            [
              "Saturday evening buffet, 100 guests",
              "$10,250"
            ]
          ]
        },
        {
          "type": "note",
          "text": "Drinks, taxes and gratuity are extra."
        }
      ]
    },
    {
      "id": "js-photo",
      "kind": "two-photos",
      "photos": [
        {
          "image": "jsroom",
          "alt": "J’s Restaurant dining room with a lit fireplace and white tablecloths"
        },
        {
          "image": "jspatio",
          "alt": "J’s own patio beside the restaurant, with white tablecloths under the vines"
        }
      ]
    },
    {
      "id": "js-restaurant",
      "chapter": "J’s Restaurant",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "J’s Restaurant, all yours"
        },
        {
          "type": "text",
          "text": "A plated lunch or dinner with indoor seating for up to 52, for intimate weddings, showers and celebrations."
        },
        {
          "type": "table",
          "head": [
            "J’s Restaurant",
            "Rental",
            "Food minimum"
          ],
          "rows": [
            [
              "Day, Wed–Thu",
              "$1,250",
              "$1,500"
            ],
            [
              "Day, Fri–Sun",
              "$1,750",
              "$2,000"
            ],
            [
              "Evening, Thu",
              "$2,000",
              "$2,000"
            ],
            [
              "Evening, Fri–Sat",
              "$2,000",
              "$3,500"
            ]
          ]
        },
        {
          "type": "section",
          "heading": "Hours",
          "text": "Days 11:30 AM–2:30 PM. Evenings 5:30–10:00 PM.",
          "small": true
        },
        {
          "type": "section",
          "heading": "Included",
          "text": "Every buyout includes J’s patio, the front gardens and the grounds around the restaurant. Start with a stand-up cocktail hour on the patio, then move indoors for your meal. White tablecloths, place settings, silverware and a planned timeline are included too.",
          "small": true
        },
        {
          "type": "note",
          "text": "2026 prices. A 7% meals tax and 20% house charge are extra. Alcohol doesn’t count toward the food minimum."
        }
      ]
    },
    {
      "id": "patio-photo",
      "kind": "photo",
      "photo": {
        "image": "patio",
        "alt": "The winery patio, covered in vines and set for a shower"
      },
      "caption": "Under the vines on the winery patio"
    },
    {
      "id": "winery-patio",
      "chapter": "Winery patio",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "The winery patio"
        },
        {
          "type": "text",
          "text": "Open air and covered in vines, for up to 35 guests. We host one event a day."
        },
        {
          "type": "table",
          "head": [
            "Winery patio",
            "Price"
          ],
          "rows": [
            [
              "Rental, three hours plus one for setup",
              "$450"
            ],
            [
              "Lunch for 16–35 guests",
              "$50 a person"
            ],
            [
              "Lunch for 15 or fewer",
              "$800 in all"
            ],
            [
              "Extra hour",
              "$100"
            ]
          ]
        },
        {
          "type": "section",
          "heading": "Hours",
          "text": "Between 11:30 AM and 4:30 PM.",
          "small": true
        },
        {
          "type": "section",
          "heading": "Lunch includes",
          "text": "A cheese board, boxed lunch, soft drinks, dessert and a keepsake wine glass. Beer and wine can go on a tab or a cash bar.",
          "small": true
        },
        {
          "type": "note",
          "text": "2026 prices, before 7% meals tax and 20% gratuity. J’s Restaurant has its own patio, which comes with every buyout of J’s."
        }
      ]
    },
    {
      "id": "distillery-photo",
      "kind": "photo",
      "photo": {
        "image": "distillery",
        "alt": "Copper stills and columns in the distillery"
      },
      "caption": "Lunch among the copper stills"
    },
    {
      "id": "distillery",
      "chapter": "Distillery",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "The Distillery"
        },
        {
          "type": "text",
          "text": "A private lunch among our working stills, for up to 30 guests, from May to October. We host one event a day."
        },
        {
          "type": "table",
          "head": [
            "Distillery",
            "Price"
          ],
          "rows": [
            [
              "Rental, three hours plus one for setup",
              "$300"
            ],
            [
              "Lunch for 16–30 guests",
              "$45 a person"
            ],
            [
              "Lunch for 15 or fewer",
              "$720 in all"
            ],
            [
              "Extra hour",
              "$100"
            ]
          ]
        },
        {
          "type": "section",
          "heading": "Hours",
          "text": "Between 11:30 AM and 4:30 PM.",
          "small": true
        },
        {
          "type": "section",
          "heading": "Lunch includes",
          "text": "A cheese board, boxed lunch, soft drinks, a cupcake and a keepsake wine glass. Beer and wine go on your tab, and a team member stays with you throughout.",
          "small": true
        },
        {
          "type": "note",
          "text": "Before 7% meals tax and 20% gratuity. Prices to be confirmed for 2027."
        }
      ]
    },
    {
      "id": "terrace-photo",
      "kind": "photo",
      "photo": {
        "image": "terrace",
        "alt": "The Terrace Bar beside the vineyard"
      },
      "caption": "The Terrace Bar, beside the vines"
    },
    {
      "id": "terrace-bar",
      "chapter": "Terrace Bar",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "The Terrace Bar"
        },
        {
          "type": "text",
          "text": "A private wine tasting beside the vineyard, Monday–Friday, for up to 30 guests."
        },
        {
          "type": "table",
          "head": [
            "Terrace Bar",
            "Price"
          ],
          "rows": [
            [
              "Reserving the bar",
              "$100"
            ],
            [
              "Tasting of eight wines",
              "$30 a person"
            ],
            [
              "Cheese plate",
              "$8 a person"
            ]
          ]
        },
        {
          "type": "section",
          "heading": "What to expect",
          "text": "Your host pours for 70 minutes, and everyone keeps the glass. Stay for lunch at The Knoll if you like.",
          "small": true
        },
        {
          "type": "section",
          "heading": "Booking",
          "text": "Please book two weeks ahead.",
          "small": true
        },
        {
          "type": "note",
          "text": "2026 prices, before 7% meals tax and 20% gratuity."
        }
      ]
    },
    {
      "id": "cake-photo",
      "kind": "photo",
      "photo": {
        "image": "cake",
        "alt": "Three-tier wedding cake with fresh roses"
      },
      "caption": "And then, the cake"
    },
    {
      "id": "wedding-package",
      "chapter": "Weddings",
      "sparkle": true,
      "kind": "text",
      "theme": "wine",
      "align": "top",
      "blocks": [
        {
          "type": "script",
          "text": "Happily ever after"
        },
        {
          "type": "heading",
          "text": "The complete winery wedding"
        },
        {
          "type": "stats",
          "items": [
            {
              "value": "Coming soon",
              "label": "Pavilion weddings may be offered in 2028"
            }
          ]
        },
        {
          "type": "list",
          "items": [
            "Six hours in the Pavilion, with ceremony and rehearsal",
            "Your own coordinator",
            "Cocktail hour and a three-course plated dinner",
            "Open bar, wine toast and table wine",
            "Wedding cake and a late-night snack",
            "Linens, china, centerpieces and ceremony flowers",
            "A custom-label bottle for each couple"
          ]
        },
        {
          "type": "section",
          "heading": "Or marry at J’s",
          "text": "An intimate wedding for up to 52, with cocktails on J’s patio and a plated meal indoors. J’s own section has the rental and food minimums.",
          "small": true
        },
        {
          "type": "note",
          "text": "Pavilion weddings are not available to book yet. We will share details when this is ready."
        }
      ]
    },
    {
      "id": "party-photos",
      "kind": "two-photos",
      "photos": [
        {
          "image": "lawnceremony",
          "alt": "Wedding ceremony on the lawn with the hills and church steeple behind"
        },
        {
          "image": "dance",
          "alt": "Guests dancing in the Pavilion"
        }
      ]
    },
    {
      "id": "reviews",
      "chapter": "Reviews",
      "kind": "text",
      "theme": "paper",
      "align": "top",
      "blocks": [
        {
          "type": "heading",
          "text": "What couples say"
        },
        {
          "type": "quote",
          "text": "Everyone raved about the food and wine…",
          "by": "Stephanie, WeddingWire, 2011"
        },
        {
          "type": "stats",
          "sideBySide": true,
          "items": [
            {
              "value": "4.9 of 5",
              "label": "WeddingWire, 24 reviews, 98% recommend"
            },
            {
              "value": "5 of 5",
              "label": "The Knot, 13 reviews"
            }
          ]
        },
        {
          "type": "photos",
          "photos": [
            {
              "image": "orchardceremony",
              "alt": "Wedding ceremony beside the apple trees in bloom"
            }
          ]
        },
        {
          "type": "note",
          "text": "Ratings as shown in December 2026."
        }
      ]
    },
    {
      "id": "visit",
      "chapter": "Contact",
      "sparkle": true,
      "kind": "text",
      "theme": "wine",
      "align": "centered",
      "blocks": [
        {
          "type": "script",
          "text": "Until we meet"
        },
        {
          "type": "heading",
          "text": "Come see it and taste the wine",
          "foil": true
        },
        {
          "type": "text",
          "text": "Tell us your date, your guest count and what you’re celebrating."
        },
        {
          "type": "contact",
          "email": "support@nashobawinery.com",
          "address": "100 Wattaquadock Hill Road\nBolton, MA 01740"
        }
      ]
    }
  ]
};
