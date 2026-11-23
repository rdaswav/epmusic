# Phase 1 — Content & Structure Audit: www.epmusic.com.au

**Audit date:** 13 July 2026
**Method:** Full crawl of all URLs listed in the Wix-generated sitemap index (`/sitemap.xml` → pages, store-products, blog-posts, blog-categories sitemaps), plus one page (`/credits`) discovered via the site navigation but absent from the sitemap. 33 URLs fetched; verbatim text, headings, images, forms, payment elements and internal links extracted from the server-rendered HTML.

**Scope note:** Copy below is extracted **as-is** (including typos, e.g. "euducator", "Kindess", "memborable", "alway", "receving"). Content changes are out of scope for this project; typos are recorded in the Flags section only so the client can decide separately.

---

## 1. Site map — all live URLs

| # | URL | Page | Template type | In sitemap? |
|---|-----|------|---------------|-------------|
| 1 | `/` | Home ("about" + "contact" one-pager) | Custom | Yes |
| 2 | `/musicals` | Musicals hub (poster grid) | Custom | Yes |
| 3 | `/itsajungleoutthere` | Musical detail: It's A Jungle Out There | Musical detail | Yes |
| 4 | `/whenigrowup` | Musical detail: When I Grow Up | Musical detail | Yes |
| 5 | `/the-prize` | Musical detail: The Prize | Musical detail | Yes |
| 6 | `/the-talent-show` | Musical detail: The Talent Show | Musical detail | Yes |
| 7 | `/christmasmusical` | Musical detail: The Christmas Story | Musical detail | Yes |
| 8 | `/shopprimaryschoolmusicals` | "buy." — shop grid (Wix Stores) | Store category | Yes |
| 9 | `/videos` | Videos (YouTube embeds) | Custom | Yes |
| 10 | `/ourteam` | Our team (bios) | Custom | Yes |
| 11 | `/contact-8` | Contact (form + phone/email/social) | Custom | Yes |
| 12 | `/reviews` | Reviews (testimonials) | Custom | Yes |
| 13 | `/workshops` | Workshops | Custom | Yes |
| 14 | `/ourclients` | Our clients (school list) | Custom | Yes |
| 15 | `/submissions` | Submissions (for writers) | Custom | Yes |
| 16 | `/credits` | Credits | Custom | **No — nav only** |
| 17 | `/blog` | Blog index | Wix Blog | Yes |
| 18–22 | `/post/…` ×5 | Blog posts (see §6) | Wix Blog post | Yes |
| 23–33 | `/product-page/…` ×11 | Store products (see §5) | Wix Stores product | Yes |

**Primary nav (identical on every page):** about (→ `/`), musicals, our team, reviews, buy (→ `/shopprimaryschoolmusicals`), workshops, contact (→ `/contact-8`), blog, then under "More...": our clients, submissions, videos, credits. Site header also has a Wix "Log In" button and a search field (`Search...`).

---

## 2. Global (site-wide) elements

These appear on every page and are documented once.

### 2.1 Header
- Logo image, alt: "EPmusic Primary School Musicals Logo"
- `<h1>` "EPmusic" / `<h1>` "Primary School Musicals" (two H1s in the header on the home page — see Flags)
- Nav menu as above; "Log In" button (Wix members); search input placeholder `Search...`
- Social icons: Instagram, Facebook, Youtube

### 2.2 Mailing-list strip
> Join our mailing list and never miss out on an update or special offer!

Form: input `Email Address`, button **Subscribe Now**.

### 2.3 Footer contact block (present on home; contact details repeated site-wide in footer)
> Email us at **epmusicmail@gmail.com** — Call us on **+61 414 697 761**
> Copyright © EPmusic

---

## 3. Main pages — verbatim inventory

### 3.1 Home — `https://www.epmusic.com.au`

- **`<title>`:** EPmusic - Primary School Musicals
- **Meta description:** "EPmusic creates affordable, funny and modern primary school musicals. The scripts are relatable for primary school aged children and the songs are catchy, encompass a variety of styles and are bound to have the audience singing along!"
- **Purpose:** Landing page. Combines the "about" section (company intro, why do a musical, workshops, pricing, catalogue teaser) and a "contact." section (email, phone, contact form) in one scrolling page. The nav item "about" points here.

**Headings & body copy (verbatim):**

> **about.**
>
> EPmusic - Primary School Musicals
>
> EPmusic - Primary School Musicals is an Australian company that is solely dedicated to creating musicals suitable for primary school aged students all over the world. Our primary school musicals are written by experienced teachers and writers with school performances in mind. The scripts are exciting, modern, funny and deliver an important message that children can relate to. The musical numbers are catchy, encompass a variety of styles and are bound to have the audience singing along! Check out the 'our clients' page to see who is putting on wonderful productions of EPmusic musicals.
>
> Each musical can be easily adapted to suit schools of any size. You can have a lead cast and a small chorus or the entire school participating. The musicals come complete with performance tracks for the production as well as rehearsal tracks to aid in the teaching process and make it possible for any school to take part, regardless of whether there is a performing arts teacher on staff.
>
> **Why should your primary school put on a musical?** *(H6)*
>
> Putting on a primary school musical is an excellent way of showcasing the talents of the students in your school. They provide a platform for students to express themselves creatively, work in a collaborative environment, and develop their vocal, acting and dancing skills. Most importantly, being part of a musical can help students gain confidence and for many students, it is often the most memorable experience they will have in their 7 years of primary school.
>
> **Workshops and Support**
>
> EPmusic is here to provide support during your musical journey in any way that we can. We are just an email or a phone call away and always more than happy to help! Our clients based in Victoria (Australia) have the option of hiring a member of our team to teach the material to the students, providing direction and/or choreography workshops. Head to the 'our team' page to find out about our presenters. Our team members can have as much or as little involvement as your school requires. Check out the 'workshops' page to find out more.
>
> **Pricing**
>
> At EPmusic, we provide total musical packages at great prices. We do NOT charge royalties. The price quoted includes everything you need to perform the musical: script, rehearsal tracks, performance tracks (including sound effects) and one performing rights licence. Find out more on our 'buy' page.
>
> **Check us out**
>
> We currently have four exciting primary school musicals available for purchase, with a fifth one coming soon! Check them out here. Listen to the songs, read excerpts from the scripts and drop us an email if you are interested in purchasing one for your next production!
>
> Warmest wishes,
>
> From the team at EPmusic.
>
> **contact.**
>
> **Primary School Musicals**
>
> Email us at **epmusicmail@gmail.com**
>
> Call us on **+61 414 697 761**
>
> Or use the contact form below:

**Images:** Hero photo of cast (no alt); production-photo gallery with captions "It's A Jungle Out There King Raja on Throne", "When I Grow Up", "It's A Jungle Out There Frog Jai", "When I Grow Up Rachel Character", "When I Grow Up Ashley character", "When I Grow Up Sheldon Character"; alts include "Cast of It's A Jungle Out There at the end of a dance number.", "Frog character in It's A Jungle Out There.", several generic "Primary School Musicals" alts, EPmusic logo, social icons.

**Forms:** (a) mailing-list subscribe; (b) contact form — inputs: `Name and name of school (if applicable)`, `Email (please check for accuracy)`, `Subject`, `Number of performances (if applicable)`, `Message`; submit **Send**; success message "Success! Message received."

**Internal links out:** `/musicals` ("here"), all nav pages, `mailto:epmusicmail@gmail.com`, `tel:+61414697761`.

---

### 3.2 Musicals hub — `/musicals`

- **`<title>`:** musicals | EPmusic
- **Meta description:** "All of EPmusic's musicals in one place! Click on the posters to find out more about each show, listen to song samples and read a sample of the script."
- **Purpose:** Visual index of the five shows; poster images link to the five detail pages.

**Copy (verbatim):**

> **musicals.**
> Click on the poster for details *(H5)*
> THE TALENT SHOW *(H6)*
> Ages 8-12 (lead cast)
> IT'S A JUNGLE OUT THERE *(H6)*
> WHEN I GROW UP *(H6)*
> THE PRIZE *(H6)*
> THE CHRISTMAS STORY *(H6)*

**Images:** poster covers, alts: "It's A Jungle Out There Primary School Musical Cover", "When I grow up Primary School Musical Cover", "The Prize Primary School Musical Cover", "The Christmas Story Cover.png", "Empty Stage" (background), Talent Show poster has **no alt**.

**Internal links out:** five musical detail pages.

**Flag:** only The Talent Show shows an "Ages 8-12 (lead cast)" line on this grid; the other four posters carry no facts (age/duration/cast) at grid level. Cast size, run time and price require a click-through — see Buyer-persona gap analysis (§7).

---

### 3.3 Musical detail — `/itsajungleoutthere`

- **`<title>`:** It's A Jungle Out There | EPmusic
- **Meta description:** "It's A Jungle Out There is a funny and powerful musical with an anti-bullying message. In the heart of the jungle, all of the animals have an important role to play. All except the frogs. King Raja has deemed them to be insignificant outcasts and they get pushed around and disrespected by the other animals. When an unlikely friendship forms between a frog and a lion, the order is thrown into disarray. Moral: Don't be afraid to go against what is popular in order to stand up for what is right."
- **Purpose:** Full sales page for one show: fact panel, synopsis, script sample (PDF), song list, cost/inclusions, choreography-video upsell, reviews, trailer video.

**Fact panel (verbatim; labels are H1s, values H6s — see Flags):**

| Label | Value |
|---|---|
| Ages | 8-12 years (lead cast) |
| Duration | 80 minutes (approx.) |
| Featured Roles | 25 (flexible) |
| Ensemble Size | Adjustable (Whole school or small ensemble) |
| Songs | 13 |
| Cost | $250 - Digital package includes: script, sheet music, all tracks, backdrop, performing rights licence (up to two performances) |

**synopsis. (verbatim):**

> In the heart of Chanda, an Indian jungle, all of the animals have an important role to play. All except the frogs. King Raja has deemed the frogs to be insignificant outcasts and they get pushed around and disrespected by the other animals.
>
> When an unlikely friendship forms between a frog and a lion (Jai and Frankie), the other animals are not quite sure what to make of it. Frankie hopes that if he can help Jai be more like the other animals, the frogs might find a way to fit in. Maybe they could learn to sing like the birds, be tough like the lions, wise like the owls or funny like the monkeys.
>
> But alas, Jai fails in his pursuits. And to make matters worse, when King Raja hears of the new friendship, he threatens to exile the frogs and any animal found to be associating with them.
>
> Will the other animals ever learn to appreciate the frogs? Will Jai learn to stand up for himself? Or will the evil King Raja continue to rule Chanda through fear and intimidation? Find out in the powerful and entertaining comedy drama: It’s A Jungle Out There.
>
> Moral: Don’t be afraid to go against what is popular, in order to stand up for what is right. It's A Jungle Out There is an uplifting musical that embraces diversity and has a strong anti-bullying message.

**script sample.** — link "It’s A Jungle Out There" → PDF `/_files/ugd/04d64a_3bee50a1515c40098d25d49944fc4657.pdf`

**musical numbers. (verbatim list):** It's A Jungle Out There / Without Me / Who Do They Think They Are? / Who Do They Think They Are? (Reprise) / The Family / The Bird's Song / Believe in Yourself / Good Time / Without Me (Reprise) / For You / Now or Never / Believe in Yourself (Reprise) / It's A Jungle Out There (Finale)

**cost. AU$250 (verbatim):**

> Includes everything you need to rehearse and perform the show:
> - Script (PDF)
> - FREE editable script (Word file)
> - Rehearsal tracks - with vocals (MP3)
> - Performance tracks - backing tracks and sound effects (MP3)
> - Sheet music - includes chords, lyrics and melody line notation
> - Digital backdrops (JPEG) — Jungle Backdrop (Cartoon), Image by Freepik; Jungle Backdrop (Realistic), Image by Frimufilms on Freepik
> - Cover artwork that can be used on programs, posters, and other advertising material (PNG)
> - Performing Rights Licence - entitles you to TWO performances of the show (if performing the show more than twice, you will require an additional licence at AU$35 per additional performance)
>
> If you would like to order a physical, ring-bound copy of the script, please let us know! It will be an additional AU$25 plus shipping.
>
> \* EPmusic is royalty free! We do NOT take a percentage of your ticket sales.

Button **Buy musical** → `/product-page/it-s-a-jungle-out-there-complete-script-rehearsal-tracks-performance-tracks`. Link "Performing Rights Licence" → PDF `/_files/ugd/04d64a_26b2e6e7db4d4ba39d2fb3b8ba4591a1.pdf`.

**music samples.** — audio players (Wix audio, no text content).

**choreography videos (optional extra). (verbatim):**

> If choreography is not your strong suit, or if you'd just like to save some time, add 'It's a Jungle Out There - Choreography Videos' to your musical purchase. Elisa, our talented co-choreographers, will take you through each step for all of the 'It's a Jungle Out There' dance numbers in these instructional videos.
>
> The cost of the videos is AU$100. The videos are free for schools that purchase choreography workshops.

Button **Buy video** → `/product-page/it-s-a-jungle-out-there-choreography-video`.

**audience/staff reviews. (verbatim):**

> "What a great message for the students. So relevant and powerful and it was delivered in such a comical way."
> "It was absolutely brilliant. The music was outstanding."
> "The best primary school musical I've ever seen!"

**student reviews. (verbatim):**

> "I love dancing, singing and acting which is what gave me inspiration to audition for the amazing, spooky and funny musical ‘It’s A Jungle Out There’."
> "I always wanted to be part of a school musical and here I am playing the role of a lion. Dreams can come true."
> "I've loved this year for many reasons but most of all, because I have made it into this incredible musical! I've loved the way it has all come together and my favourite songs are probably 'Now or Never' and 'For You'."

**It's A Jungle Out There - Trailer** — YouTube embed `PDRdRy0yKnQ`. Link "Back to Musicals" → `/musicals`.

**Images:** show cover (alt "It's A Jungle Out There Cover"), sheet-music sample (alt "Sheet music example for It's A Jungle Out There"), two backdrop previews (filename-style alts).

---

### 3.4 Musical detail — `/whenigrowup`

- **`<title>`:** When I Grow Up | EPmusic
- **Meta description:** "When I Grow Up is the story of a young girl searching to find her place in the world. Ashley is under pressure from her parents to find a career path she can work towards. After receving a less than satisfactory report one term, Ashley's Dad decides to take her out into the 'real world' to snap her out of her daydreaming and help her find her niche. Join Ashely on her journey of self-discovery." *(sic: "receving", "Ashely")*
- **Purpose:** Sales page for When I Grow Up. Same section pattern as §3.3.

**Fact panel:** Ages: 8-12 years (lead cast) · Duration: 60 mins (approx.) · Featured Roles: 31 (flexible) · Ensemble Size: Adjustable (whole school or small ensemble) · Songs: 11 · Cost: "$250. Digital package includes: script, sheet music, all tracks, backdrops, performing rights licence (up to two performances)"

**synopsis. (verbatim):**

> “What do you want to be when you grow up?” is a question that is often asked of children. But Ashley doesn’t know how to answer. At twelve years old, Ashley is under pressure from her parents and teachers to choose a career path that she can work towards. After receiving a less than satisfactory school report one term, Ashley’s Dad decides to take her out into the ‘real world’ to snap her out of her day-dreaming and help her find her niche. Join Ashley on her journey of self-discovery, where she will meet less-than-honest lawyers, trustworthy teachers, drama-queen doctors, a polite and polished plumber and many more colourful characters along the way. Will Ashley discover where she belongs? Or will she be doomed to a life of underachieving? Find out in the hilarious comedy drama: When I Grow Up.
>
> Moral: Take your time to find out who you are. Everyone is unique, and we all discover our strengths at different times in our lives.

**script samples.** — two PDF links: "Cover to Scene1", "The IT Scene".

**musical numbers.:** 1. The Whole World at My Fingertips / 2. If I'm Just Me / 3. Bend the Truth / 4. Keep Them in Line / 5. Don't Drop the Scalpel / 6. I Know What's Best / 7. Turn it Off and On / 8. We're The Police / 9. Plumbing Week to Week / 10. The Deep Blue Sea / 11. The Whole World at Your Fingertips (Finale)

**song samples.** — audio players.

**cost. AU$250:** same inclusion list pattern as §3.3, with "13 digital backdrops (JPEG) — Images by Freepik"; physical script "an additional AU$25 plus shipping"; royalty-free line identical. Button **Buy musical** → `/product-page/when-i-grow-up-complete-musical-pack`.

**choreography videos (optional extra). (verbatim):**

> If choreography is not your strong suit, or you'd just like to save some time, add 'When I Grow Up - Choreography Videos' to your musical purchase. Elisa will take you through each step for nine of the 'When I Grow Up' numbers in these instructional videos. Choreography by Laura Evans.
>
> The cost of the videos is AU$100. The videos are free for schools that purchase choreography workshops.

**audience/staff reviews. (verbatim, attributed):**

> "As a graduate teacher, I was feeling overwhelmed with the task put upon me; to put on a whole school production. The task was made much easier with EPmusic's 'When I Grow Up'. The script is hilarious, the music is catchy and so much fun, and the parents were saying that it was the best school production they had ever seen! The children of St Bridget's are still singing the songs weeks later! Elisa from EPmusic was so helpful and supported me throughout the entire process. When the time comes to put on another school production, I will definitely select another EPmusic musical. Thank you!"
> — Jessica La Mari, Music Teacher at St Bridget's Primary School, Melbourne
>
> "When I Grow Up went really well! It was well received, mainly as each student had their time to shine - I'll be sure to do it again one day!"
> — Nathan Hamdorf, Performing Arts Teacher at Walkerville Primary School, Adelaide
>
> “I was watching it early in the piece and the thought occurred to me that there must have been a professionalisation of school musicals. It looked like a professional production which any other school could take the script for and easily adapt to their own school. It was fun for the kids, had great themes, and a bit like The Simpsons had enough to appeal to adults as well.”
> — Parent, St Luke's Primary School Wantirna, Melbourne
>
> “I couldn't stop smiling and even had a tear in my eye!”
> — Grandmother, St Luke's Primary School Wantirna, Melbourne

**student reviews. (verbatim):**

> "The musical has been a delight. I have learnt to project my voice and read my lines clearly."
> "I have enjoyed my role as the main character ‘Ashley’ in the musical because it is fun to see everyone putting in their all. When I grow up I want to become a famous singer and see my name in lights!"
> "I have enjoyed the musical a lot. It has been really fun to watch it all come together. When I grow up I would like to become a teacher or an actor."

**When I Grow Up - Trailer** — YouTube embed `LfQOkOwtEy8`. Link "Back to Musicals".

---

### 3.5 Musical detail — `/the-prize`

- **`<title>`:** The Prize | EPmusic
- **Meta description:** "In the town of Silvercliff, the villagers are alway on the lookout for 'The Prize'. They long for even a glimpse of the elusive figure. 'The Prize', they say, will bring happiness, riches, success - whatever one desires. Who will be the first to find 'The Prize'? Journey with Map, Zip and the villagers of Silvercliff on their quest to find 'The Prize'. Moral: It is not the end goal that is the most important thing; it's the journey. Kindess, friendship and love conquer all." *(sic: "alway", "Kindess")*

**Fact panel:** Ages: 8-12 years (lead cast) · Duration: 65 mins (approx.) · **Feature Roles**: 25 (flexible) *(label differs from other pages' "Featured Roles")* · Ensemble Size: Adjustable (whole school or small ensemble) · Songs: 10 · Cost: "$250. Digital package includes: script, sheet music, all tracks, backdrops, performing rights licence (up to two performances)"

**synopsis. (verbatim):**

> In the struggling town of Silvercliff, the villagers are always on the lookout for ‘The Prize’. They long for even a glimpse of the elusive figure. Who or what is ‘The Prize’? Well, no one knows exactly. But they know it’s incredibly hard to obtain. And they know they want it. ‘The Prize’, they say, will bring happiness, riches, success – whatever one desires.
>
> A rivalry between two villagers, Map and Zip, leads to a challenge to see who will be the first to find ‘The Prize’. Each with their own support crew, Map and Zip journey into the formidable Forest of Maisha where they will have to face the elements of earth, wind, water and fire. The tribesmen and women of the forest will challenge the travellers and teach them lessons along their journey. But will they listen?
>
> Journey with Map, Zip and the villagers of Silvercliff on their quest to find ‘The Prize’. Will good triumph over evil? Will anyone ever find ‘The Prize? And who will learn the most valuable lesson of all?
>
> Find out in…
> The Prize.
>
> Moral: It is not the end goal that is the most important thing; it’s the journey. Kindness, friendship and love conquer all.

**script sample.** — PDF link "The Prize".

**musical numbers.:** 1. The Silvercliff / 2. Eyes on the Prize / 3. Stay Grounded / 4. Daisy Chain / 5. Go with the Flow / 6. Get Excited / 7. Love Is / 8. Nearly There / 9. The Journey / 10. Silvercliff (Finale)

**cost. AU$250:** same pattern; "2 Digital Backdrops (JPEG) — Silvercliff Backdrop, Image by Freepik; Forest of Maisha Backdrop"; physical script +AU$25; royalty-free line. Button **Buy musical** → `/product-page/the-prize-complete-musical-package`.

**choreography video (optional extra). (verbatim):**

> If choreography is not your strong suit or if you'd just like to save some time, add 'The Prize Choreography Video' to your musical purchase. Our talented choreographer, Annabelle, will take you through each step for all ten of The Prize songs in these instructional videos at a cost of AU$100.
>
> The videos are free for schools that purchase choreography workshops.

**reviews. (verbatim):**

> "The rehearsals are going great. The whole school is singing these sweet lyrics and dancing their hearts out... Our deputy said this song is written for our school. Such a wholesome musical."
> — Diane Macdonald, Performing Arts Teacher, St John's Bundaberg, Queensland

**The Prize trailer (verbatim intro):**

> In 2020, St Luke's Primary School produced an 'online' version of The Prize due to Covid-19 restrictions. Here is a sneak peak from the world premiere of The Prize!

---

### 3.6 Musical detail — `/the-talent-show`

- **`<title>`:** The Talent Show | EPmusic
- **Meta description:** "Olivia is a talented musician with a bright future. When a school talent show is announced, she is overwhelmed with anxiety at the thought of performing in front of an audience. She comes face to face with her fears when she meets Worry, a pessimistic, sarcastic troublemaker who casts fear and doubt into the hearts of everyone he meets. Olivia soon learns she’s not the only one who struggles with Worry. An unlikely group forms an alliance and attempt to conquer Worry before the talent show."

**Fact panel:** Ages: 8-12 years (lead cast) · Duration: 60 mins (70 mins with optional material) · Featured Roles: 29 (flexible) · Ensemble Size: Adjustable (whole school or small ensemble) · Songs: 11 · Cost: "$250. Digital package includes: script, all tracks, backdrops, performing rights licence (up to two performances)." *(note: hero cost line omits "sheet music", though the cost section below includes it — see Flags)*

**synopsis. (verbatim):**

> Olivia is a talented musician with a bright future. When a school talent show is announced, Olivia finds herself overwhelmed with anxiety at the prospect of performing in front of an audience. She comes face to face with her fears when she meets Worry, a pessimistic, sarcastic troublemaker who casts fear and doubt into the heart of everyone he meets. Olivia tries to learn from her classmates, who seem to cruise through life without a care in the world. Natasha; an effortlessly talented dancer, Steven; an insufferable know-it-all, Camryn; the star basketball player and Blake; the meanest, toughest kid in school. But things are not as they seem, and Olivia soon learns that she’s not the only one who struggles with Worry. The motley crew form an alliance and set out to conquer Worry in time for the talent show.
>
> Will they find a way to defeat Worry? Will Olivia find the courage to enter the talent show? And who will win the giant jar of lollies?! Find out in…
> The Talent Show
>
> Themes: Anxiety · Self-acceptance · Courage · Friendship

**script sample.** — PDF link "The Talent Show".

**musical numbers.:** 1. The Talent Show / 2. What If... / 3. Perfect / 4. Cuber Club (optional) / 5. Gaming (optional) / 6. Fight for the Win / 7. Don't Try / 8. The Teacher's Lounge / 9. War on Worry / 10. Just Play / 11. The Talent Show (Finale)

**cost. AU$250:** same pattern; "Sheet music - Includes chords, lyrics, melody line notation"; "8 Digital Backdrops (JPEG)"; physical script +AU$25; royalty-free line. Button **Buy musical** → `/product-page/the-talent-show-musical-package`.

**choreography video (optional extra). (verbatim):**

> If choreography is not your strong suit or if you'd just like to save some time, 'The Talent Show Choreography Video' will soon be available for purchase. In these instructional videos, Elisa will take you through each step for the following numbers in 'The Talent Show':
> The Talent Show (Opening Number) / Perfect / Cuber Club / Gaming / Fight for the Win / Don't Try / The Teacher's Lounge / War on Worry / The Talent Show (Finale)
> Cost: AU$100. The videos are free for schools that purchase choreography workshops.

*(Note: this section says the videos "will soon be available", but the shop already sells "The Talent Show - Choreography Videos" at $100 and there is no Buy-video button on this page — see Flags.)*

**audience/staff reviews. (verbatim):**

> "Just wanted to drop you a quick note to say how amazed (and impressed!) I was with 'The Talent Show'. It was absolutely fantastic, it was honestly hard to believe that they're in primary school. No doubt a mountain of time, thought and effort went into producing such a wonderful show."

**student reviews. (verbatim):**

> "My favourite song from The Talent Show is ‘What If’ because sometimes I get a little anxiety speaking in public".
> "I am excited about the musical because the story sounds really interesting and the songs are very catchy".

**The Talent Show trailer** — video embed. Link "Back to 'musicals'".

---

### 3.7 Musical detail — `/christmasmusical`

- **`<title>`:** The Christmas Story | EPmusic
- **Meta description:** "The Christmas Story ties all your favourite Christmas carol classics into three heart-warming tales that will leave the audience feeling the true spirit of Christmas. The first story tells of Jesus' birth. The second is the story of Saint Nicholas. And the third story is a retelling of the Willam Dean Howells classic 'Christmas Every Day'." *(sic: "Willam")*

**Fact panel:** Ages: 8-12 years (lead cast) · Duration: 60 mins (approx.) · Featured Roles: 30 (flexible) · Ensemble Size: Adjustable (whole school or small ensemble) · Songs: 11 · Cost: "$200. Digital package includes: script, sheet music, all tracks, backdrops, performing rights licence (up to two performances)"

**synopsis. (verbatim):**

> ‘The Christmas Story’ ties all your favourite Christmas carol classics into a heart-warming story that will leave the audience feeling the true spirit of Christmas. The musical can be easily taught in one school term and will allow each and every one of the students in your school to shine.
>
> ‘The Christmas Story’ is told in three parts and explores the true meaning of Christmas. The first story tells of Jesus’ birth. The second is the story of Saint Nicholas. And the third story is a retelling of the William Dean Howells classic ‘Christmas Every Day’.
>
> Intertwined in these three tales are 10 classic Christmas carols including ‘Away in a Manger’, ‘Jolly Old St Nicholas’ and ‘Deck the Halls’ as well as an original opening number. You can easily add or subtract songs according to the number or size of your classes.
>
> So, what are you waiting for? Christmas?! Come and celebrate ‘The Christmas Story’…

**script sample.** — PDF link "The Christmas Story".

**musical numbers.:** 1. The Christmas Story / 2. Away in a Manger / 3. The First Noel / 4. Go Tell It on the Mountain / 5. We Three Kings / 6. Jolly Old Saint Nicholas / 7. Up on the Housetop / 8. O Christmas Tree / 9. Deck the Halls / 10. O Holy Night / 11. We Wish You a Merry Christmas

**cost. AU$200:** same pattern; "5 digital backdrops (JPG) — Images by Freepik"; **physical script "an additional AU$20 plus shipping"** *(other shows: AU$25 — see Flags)*; royalty-free line. Button **Buy musical** → `/product-page/the-christmas-story`.

**Closing caption (verbatim):** "St Joseph's Bombala's (NSW) production of EPmusic's 'The Christmas Story'." Link "Back to Musicals". *(No reviews or choreography-video section on this page.)*

---

### 3.8 Shop — `/shopprimaryschoolmusicals`

- **`<title>`:** Shop Primary School Musicals | EPmusic Primary School Musicals
- **Meta description:** "Buy original and affordable primary school musicals. Each pack comes complete with everything you need to make your primary school musical a success!"
- **Purpose:** Wix Stores category grid ("buy."). All 11 products with prices, linking to product pages.

**Copy (verbatim):**

> **buy.**
> Click on the item to find out exactly what is included

**Products listed (name — price, verbatim label):**

| Product | Price | Note label |
|---|---|---|
| The Talent Show - Musical Package | $250.00 | |
| The Talent Show - Choreography Videos | $100.00 | "Optional extra!" |
| When I Grow Up - Musical Package | $250.00 | |
| When I Grow Up - Choreography Videos | $100.00 | "Optional extra!" |
| It's A Jungle Out There - Musical Package | $250.00 | |
| It's a Jungle Out There - Choreography Videos | $100.00 | "Optional extra!" |
| The Prize - Musical Package | $250.00 | |
| The Prize - Choreography Videos | $100.00 | "Optional extra!" |
| The Christmas Story - Musical Package | $200.00 | |
| Additional Performing Rights Licence | $35.00 | |
| Perusal Scripts | $50.00 | |

> Currency conversions are estimates and should be used for informational purposes only.

Link "Back to musicals" → `/musicals`.

**Images:** product thumbnails — most have **no alt text**; one exception: "Annabelle in The Prize Choreography video".

---

### 3.9 Videos — `/videos`

- **`<title>`:** Primary School Musicals EPmusic Videos
- **Meta description:** "EPmusic Primary School Musicals create high-quality and memborable productions. See for yourself in these videos!" *(sic: "memborable")*
- **Purpose:** Gallery of YouTube embeds.

**Headings (verbatim, each an H2):** videos. *(H1)* / When I Grow Up - Trailer / It's A Jungle Out There - Trailer / Clip from the 'IT Scene' in When I Grow Up / 'Now or Never' from It's A Jungle Out There / The Prize - Trailer / When I Grow Up Choreography Preview / It's A Jungle Out There Choreography Preview

**Embeds observed in SSR HTML:** YouTube `LfQOkOwtEy8` (WIGU trailer), `PDRdRy0yKnQ` (Jungle trailer); remaining players lazy-loaded client-side.

---

### 3.10 Our team — `/ourteam`

- **`<title>`:** Primary School Musicals - EPmusic Team
- **Meta description:** "At EPmusic our writers are experienced primary school music teachers and performing arts experts creating funny and modern musicals that children can relate to."
- **Purpose:** People page — the four team members with photos and bios.

**Copy (verbatim):**

> **our team.**
>
> **Elisa** — Principal writer/composer
>
> Elisa is an accomplished composer, pianist and educator. She holds a Bachelor of Music (Piano Performance), a Diploma of Education and a Diploma of Languages (Italian) from Melbourne's Monash University.
>
> Elisa is an experienced Performing Arts teacher. Her roles have included Early Learning Music Specialist, Primary School Head of Performing Arts, Piano Teacher and Performing Arts euducator/Musical Director when she lived for a year in Bangalore, India. *(sic: "euducator")*
>
> In 2013, Elisa wrote ‘When I Grow Up’, which was first performed in August of the same year and achieved high accolades. She continued writing funny musicals, each containing an important message that children could easily relate to, and quickly discovered that they were highly appealing, not just to her students but to their audience as well. This inspired Elisa to start ‘EPmusic – Primary School Musicals’ which launched in 2017. Since then, primary schools around Australia have enjoyed rehearsing and performing EPmusic musicals, helping to instil a love of the arts in children and giving them an experience they will never forget.
>
> **Renata** — Co-writer
>
> Renata is a talented comic writer. She co-wrote the hilarious and powerful story of 'It's A Jungle Out There'.
>
> **Annabelle** — Choreographer
>
> Annabelle has completed professional dance training at The Space Dance and Arts Centre and Kelly Aykers Fulltime Dance. During this time she obtained both a certificate IV in Dance and Certificate IV in Dance Teaching and Management. Ever since Annabelle finished school she has been teaching dance to a variety of ages and has choreographed and directed a number of original dance productions. Annabelle has choreographed dance numbers for 'The Prize' and 'When I Grow Up'.
>
> **Laura**
>
> Laura has choreographed dances for 'When I Grow Up' and 'It's A Jungle Out There'. She is a gifted choreographer and dance teacher.

**Images:** headshots with alts "Elisa from EPmusic Primary School Musicals", "Renata from EPmusic Primary School Musicals", "Laura from EPmusic Primary School Musicals", "Annabelle from EPmusic Primary School Musicals".

*(Note: Laura has no role caption on this page; full names appear only on `/credits`.)*

---

### 3.11 Contact — `/contact-8`

- **`<title>`:** Shop Primary School Musicals | EPmusic Primary School Musicals — **duplicate of the shop page title; see Flags**
- **Meta description:** "Get in touch with EPmusic. Send us an email or give us a call if you have any questions about our primary school musicals or workshops."
- **Purpose:** Contact page: phone, email, social links, contact form.

**Copy (verbatim):**

> **contact.**
> Phone
> Email
> Social Media
> Thanks for submitting!

(The phone number **+61 414 697 761** and email **epmusicmail@gmail.com** are rendered as link elements; social icons Instagram/Facebook.)

**Form:** inputs `name`, `name-of school/theatre group`, `email`, `subject`, message field (unlabelled); submit **Send**; success text "Thanks for submitting!".

---

### 3.12 Reviews — `/reviews`

- **`<title>`:** Reviews of EPmusic Primary School Musicals
- **Meta description:** "Reviews from some of the many schools and theatre groups putting on EPmusic productions."
- **Purpose:** Testimonial wall — 13 attributed quotes from teachers, parents and directors.

**Copy (verbatim, attribution lines as rendered):**

> "As a graduate teacher, I was feeling overwhelmed with the task put upon me; to put on a whole school production. The task was made much easier with EPmusic's 'When I Grow Up'. The script is hilarious, the music is catchy and so much fun, and the parents were saying that it was the best school production they had ever seen! The children of St Bridget's are still singing the songs weeks later! Elisa from EPmusic was so helpful and supported me throughout the entire process. When the time comes to put on another school production, I will definitely select another EPmusic musical. Thank you!"
> JESSICA LA MARI / MUSIC TEACHER — ST BRIDGET'S PRIMARY SCHOOL / MELBOURNE
>
> “I was watching it early in the piece and the thought occurred to me that there must have been a professionalisation of school musicals. It looked like a professional production which any other school could take the script for and easily adapt to their own school. It was fun for the kids, had great themes, and a bit like The Simpsons had enough to appeal to adults as well.” (When I Grow Up)
> PARENT / ST LUKE'S PRIMARY SCHOOL / MELBOURNE
>
> "'When I Grow Up' went really well! It was well received, as each student had their time to shine - I'll be sure to do it again one day!"
> NATHAN HAMDORF / PERFORMING ARTS TEACHER — WALKERVILLE PRIMARY SCHOOL / ADELAIDE
>
> “I couldn't stop smiling and even had a tear in my eye!” (When I Grow Up)
> GRANDMOTHER / ST LUKE'S PRIMARY SCHOOL / MELBOURNE
>
> "EPmusic were fantastic to work with and assisted us with finding the right musical to suit our school, as well as supporting us with any changes we needed to make. The script was perfect and the kids loved the songs - all recordings and support resources were fantastic. We are using EPmusic for our next production too!" (It's a Jungle Out There)
> REBEKAH WARNER / MUSIC TEACHER — ST MARY'S PRIMARY SCHOOL / NEWBOUROUGH
>
> "We did it!! It was an incredibly positive experience for all involved. And as we know all too well, when it comes to being in a show the kids learn far more than theatre skills along the way. We had happy children, impressed parents and a very proud production team. Many thanks for your interest in our ‘little’ workshop and your personalised service. We had a blast!! Hope to use EPmusic again in the future". (When I Grow Up)
> MANDY BRANSGROVE / MANAGER — SHYAC (SOUTHERN HIGHLANDS YOUTH ARTS COUNCIL) / SOUTHERN HIGHLANDS
>
> "Amazing show with incredible support along the way. I would highly recommend this production to anyone. Parents, teachers and students absolutely LOVED it!" (When I Grow Up)
> ALANA FINN / PERFORMING ARTS TEACHER — HORSHAM PRIMARY SCHOOL / VICTORIA
>
> "The rehearsals are going great. The whole school is singing these sweet lyrics and dancing their hearts out... Our deputy said this song is written for our school. Such a wholesome musical." (The Prize)
> DIANE MACDONALD / PERFORMING ARTS TEACHER — ST JOHN'S BUNDABERG / QUEENSLAND
>
> "Thank you so much Elisa, for your wonderful script but also the ongoing support throughout the production process. The students absolutely loved and could definitely relate to the story within the script of 'When I Grow Up'. A very special heartfelt thank you to Elisa, for taking the time to come and watch, support and encourage the students on their performance night. To anyone wanting to take on their first whole school production, EPmusic and Elisa are absolutely phenomenal. Look forward to working with you again."
> ANGELA KOSTOPOULOS / PERFORMING ARTS TEACHER — OUR LADY OF FATIMA ROSEBUD / VICTORIA
>
> "We had our performance last night and it was such a joy. Each of the roles allowed our students to really blossom in ways that showed their creativity, talents and personalities. I'm very passionate about The Arts in education and I feel through this musical, it really highlighted the benefits of theatre, drama and music for primary school children. This musical was perfect for us. I happened to stumble across your website after trying to find a musical that fit the needs of a small school, our budget but also something with an important message. 'It's a Jungle Out There' fit the brief beautifully. We had many compliments about the clever script and the gorgeous music score and lyrics."
> JESSICA POUND / MUSICAL DIRECTOR — ST PETER'S PRIMARY SCHOOL COLEAMBALLY / NSW
>
> "A term of rehearsals with Year 4 students at PMPS culminated with two performances of this show in September, 2024, to great acclaim! Both a poignant and pointed look at humanity through the eyes of jungle creatures, this production is about belonging, tolerance and acceptance. The dialogue addresses it in a gentle yet focussed way, using humour and drama to drive home the key themes. The songs vary in style – from a reflective ballad, 'For You', to an anthemic call-to-action, 'Now or Never', with a rap, 'Good Time', in between – forwarding the story and action in a way that is sensitive to the plight of the characters at every turn of the page.
> Guided by classroom teachers and myself, our students were fully engaged from the beginning, and identified many connections with real-life situations along the way. I can’t recommend this show highly enough!
> Many thanks to Elisa from EPmusic who helped to shorten the script for us, was a sounding board at times, and capably ran choreography workshops at our school. Her generosity of time and input was much appreciated throughout the rehearsal and performance season.
> Some student reflections in their own words after the show, included:
> The thing Mabel (almost 10 years old) enjoyed the most about performing was being a different character and creating a new world for a while instead of being present - and I liked bowing at the end!
> Through doing the production, the thing Charlie (almost 10 years old) learnt about herself is that she can trust and be confident in herself, and doesn’t have to worry as much. A life lesson that Jack (almost 10 years old) learnt through doing the production is that your effort is your success. These are extraordinary learnings for students to take forward into their adult lives!" (It's a Jungle Out There)
> M CHADWICK / PERFORMING ARTS TEACHER — PORT MELBOURNE PS / VICTORIA
>
> "Thanks so much Elisa! And thanks for the great musicals for Australian students. They suit a whole class so well! More More please!" (It's a Jungle Out There)
>
> "We have had two wonderful experiences producing your shows: ‘When I Grow Up’ and ‘It’s a Jungle Out There’. Thank you for creating such easy shows to produce and direct. The highly engaging scripts, which we could edit to suit our cohort of students, along with the catchy music and choreography provided, made it so easy for us to bring the shows to life. We’re already looking forward to the next one!"
> PRODUCTION DIRECTOR/ — LORETO MANDEVILLE HALL TOORAK / VICTORIA

*(Note: the "More More please!" quote carries no attribution block of its own; the Loreto quote's attribution reads "PRODUCTION DIRECTOR/" with a trailing slash — see Flags.)*

---

### 3.13 Workshops — `/workshops`

- **`<title>`:** workshops | EPmusic
- **Meta description:** "Customers located in the Melbourne Metropolitan area have the option of hiring a member of our team for direction and choreography workshops." *(body says "Victoria (Australia)" — see Flags)*
- **Purpose:** Describes on-site direction/choreography workshop offering and presenters.

**Copy (verbatim):**

> **workshops.**
>
> Elisa from EPmusic with the St Luke's Primary School (VIC) cast of 'It's A Jungle Out There'
>
> Our customers located in Victoria (Australia) have the option of hiring a member of our team for direction and choreography workshops. A member of our team will come to your school and work directly with you and your students.
>
> Each workshop program can be tailored to your school or theatre group with as much or as little involvement as you require. If you don't have a music or performing arts program, EPmusic can run your production from start to finish - all you'll need to do is book the venue!
>
> Choreography not your strong suit? Relax and let EPmusic teach the dance moves to your students. Every workshop comes with FREE choreography videos so you can continue to work on what they have learnt in the workshop.
>
> If you are just wanting a little extra support, workshops are a great way to motivate the cast and ensemble, start them off on the right foot, polish their performance or to simply give them a huge confidence and energy boost before the big day!
>
> We are flexible and can work around your timetable. We offer full day and half day workshops. Contact EPmusic to discuss your specific requirements and pricing packages.
>
> Elisa with the Year 4 students of Port Melbourne Primary School.
> Elisa and the students of St Simon's Rowville in a choreography workshop.
>
> **presenters.**
> Elisa — Directing and Choreography Workshops
> Annabelle — Choreography workshops
> Laura — Choreography Workshops
>
> To find out more about our workshop presenters, head to the 'our team' page. To book a workshop for your school or theatre group, get in touch with us. We are more than happy to answer any questions you might have! *(H6)*

**Images:** workshop photos (filename alts, e.g. "DSC_0761.jpg", "IMG_3063.jpg" — see Flags), presenter headshots (alts "Annabelle Wanstall Headshot", "Laura Evans Headshot", Elisa's photo alt "primaryschoolmusicals.jpg").

**Internal links out:** `/itsajungleoutthere`, `/contact-8` (five separate links, including one split across the words "We offer full / day / and half / day workshops." — see Flags).

---

### 3.14 Our clients — `/ourclients`

- **`<title>`:** Our clients | EPmusic Primary School Musicals
- **Meta description:** "Our primary school musicals have been performed by primary schools and theatre groups all around Australia, in New Zealand and India! Here are just some of the groups and schools putting on wonderful productions of EPmusic musicals."
- **Purpose:** Social proof — long list of client schools.

**Copy (verbatim intro):**

> **our clients.**
>
> Our musicals have been performed by primary schools and theatre groups all around Australia, in New Zealand and India! Below is a list of just a few of the groups and schools putting on wonderful productions of EPmusic musicals...
>
> Students from Canberra Girls Grammar School rehearsing for 'When I Grow Up'
>
> **Just some of our fabulous clients...** *(H1)*

**Client list (verbatim, 64 entries as rendered):** Wembley Primary School, Yarraville, Melbourne, VIC, Australia · St Bridget's Primary School, Greythorn, Melbourne, VIC, Australia · Linden Park Primary School, Adelaide, SA, Australia · Oakey State School, Oakey, QLD, Australia · St Aidan's Catholic Primary School, Maroubra, Sydney, NSW, Australia · St Mel's Primary School, Mooroopna, Shepparton, VIC, Australia · Reidy Park Primary School, Mount Gambier, SA, Australia · Walkerville Primary School, Adelaide, SA, Australia · Watervale Primary School, Watervale, SA, Australia · Ascot Vale West Primary School, Melbourne, VIC, Australia · Government Higher Primary School, Govindarajanagar, Bangalore, India · Banyan Fields Primary School, Carrum Downs, VIC, Australia · St Joseph's Primary School, Bombala, NSW, Australia · Williams Primary School, Williams, WA, Australia · Spreyton Primary School, Spreyton, TAS, Australia · Beaconsfield Upper Primary School, Beaconsfield Upper, VIC, Australia · Weetangera Primary School, Weetangera, ACT, Australia · Emerson School, Dandenong, VIC, Australia · Nowra East Public School, Nowra, NSW, Australia · St Mary's School, Newborough, VIC, Australia · St Luke's Primary School, Wantirna, Melbourne, VIC, Australia · Bellingen Primary School, Bellingen, NSW, Australia · St Mark's Primary School, Drummoyne, NSW, Australia · St Joseph's Catholic Primary School, North Mackay, QLD, Australia · Apollo Parkways Primary School, Greensborough, VIC, Australia · St John's Lutheran Primary School, Bundaberg, QLD, Australia · Eltham North Primary School, Eltham North, VIC, Australia · Nhill Lutheran Primary School, Nhill, VIC, Australia · St Mary's Primary School, Newborough, VIC, Australia · Depot Hill Primary School, Depot Hill, QLD, Australia · Forestville Public School, Forestville, NSW, Australia · Canberra Girls Grammar School, Canberra, ACT, Australia · Horsham Primary School, Horsham, VIC, Australia · The Southern Highlands Youth Arts Council, Bowral, NSW, Australia · St John's Lutheran School, Bundaberg, QLD, Australia · Sawyers Valley Primary School, Sawyers Valley, WA, Australia · Port Melbourne Primary School, Port Melbourne, VIC, Australia · Morwell Park Primary School, Morwell, VIC, Australia · Te Ara Koropiko West Spreydon School, Christchurch, New Zealand · Our Lady of Fatima School, Rosebud, VIC, Australia · St John Vianney, Greenacre, NSW, Australia · Altona West Primary School, Altona, VIC, Australia · Hannam Vale Public School, Hannam Vale, NSW, Australia · St Paul Apostle North Primary School, Endeavour Hills, VIC, Australia · St Simon The Apostle School, Rowville, VIC, Australia · Liverpool West Public School, Liverpool, NSW, Australia · St Peter's Primary School, Coleambally, NSW, Australia · Christ the King Primary School, Newcombe, NSW, Australia · Boambee Public School, Boambee, NSW, Australia · Kingswood College, Boxhill South, VIC, Australia · Loreto Mandeville Hall, Toorak, VIC, Australia · Orange Anglican Grammar School, Orange, NSW, Australia · Lower Plenty Primary School, Lower Plenty, VIC, Australia · Cheltenham Primary School, Cheltenham, VIC, Australia · Templestowe Heights, Templestowe, VIC, Australia · St Michael's Primary School, Coolamon, NSW, Australia · St Paul's Catholic Primary School, Casuarina, NT, Australia · Sacred Heart Catholic Primary School, Woodroffe, NT, Australia · St Patrick's Primary School, Koroit, VIC, Australia · Rupanyup Primary School, Rupanyup, VIC, Australia · St Kilda Primary School, St Kilda, VIC, Australia · St Jude's Primary School, Langwarrin, VIC, Australia · Albert Park Primary School, Albert Park, VIC, Australia · Billanook Primary School, Montrose, VIC, Australia

*(Note: "St Mary's School, Newborough" and "St Mary's Primary School, Newborough" both appear, as do "St John's Lutheran Primary School, Bundaberg" and "St John's Lutheran School, Bundaberg" — likely duplicates; see Flags.)*

---

### 3.15 Submissions — `/submissions`

- **`<title>`:** submissions | EPmusic
- **Meta description:** "EPmusic welcome submissions of primary school musicals or plays."
- **Purpose:** Invites external writers/composers to submit work. (Audience: writers, not school buyers.)

**Copy (verbatim):**

> **submissions.**
>
> EPmusic welcomes submissions of children's musicals and plays. We love to work with creative, innovative, motivated and talented writers and composers. All writers and composers are welcome to submit, regardless of previous experience.
>
> All submissions should be sent to epmusicmail@gmail.com and include the following:
> - Information about yourself as a writer/composer/teacher, including whether your work has been published elsewhere
> - A sample of the script (PDF)
> - Song samples (MP3)
> - Cast size
> - Duration
> - Intended age of performers
>
> We will be in touch within two weeks to let you know if we would like to discuss your submission further.

**Image:** alt "Cast of It's A Jungle Out There pointing in all directions on stage".

---

### 3.16 Credits — `/credits` *(reachable from nav "More..." only; not in sitemap)*

- **`<title>`:** credits | EPmusic
- **Meta description:** "All the amazing writers, composers, choreographers, photographers and videographers involved in EPmusic productions."

**Copy (verbatim):**

> **credits.**
> **Writers** — Elisa Polimeni-Das · Renata Pantelios (It's A Jungle Out There)
> **Composer** *(heading present; no name rendered beneath it — see Flags)*
> **Choreographers** — Annabelle Wanstall · Laura Evans
> **Photographer** — Leanne Konstantinou
> **Videographers** — Nick Kozakis & Vince Bufalino - Visible Studios · Qantem Multimedia

---

### 3.17 Blog index — `/blog`

- **`<title>`:** blog | EPmusic
- **Meta description:** "EPmusic creates modern, funny, relevant and exciting musicals suitable for primary school aged children all over the world. Our packages come complete with rehearsal and backing tracks, editable scripts and the rights to perform."
- **Purpose:** Wix Blog listing. Posts shown: "'It's a Jungle Out There' makes headlines in Horsham", "Horsham Primary in 'When I Grow Up'", "St Joey's in 'The Christmas Story'", "Putting on a Primary School Production". *(The fifth post, the auditions guide, exists and is in the sitemap but was not present in the server-rendered listing — likely lazy-loaded pagination; see Flags.)*

---

## 4. Blog posts

### 4.1 `/post/it-s-a-jungle-out-there-makes-headlines-in-horsham`
**Title:** 'It's a Jungle Out There' makes headlines in Horsham · Nov 2, 2025 · 1 min read
> Horsham Primary School's production of 'It's a Jungle Out There' (directed by Alana Finn) was a huge success. Check out this article in The Weekly Advertiser.

Links: `/itsajungleoutthere`, external: theweeklyadvertiser.com.au article.

### 4.2 `/post/horsham-primary-in-when-i-grow-up`
**Title:** Horsham Primary in 'When I Grow Up' · Jul 16, 2024 · 1 min read
> Students from Horsham Primary School in Victoria put on a tremendous production of EPmusic's 'When I Grow Up', under the direction of their Performing Arts teacher, Alana Finn. Check out this write-up in The Weekly Advertiser.

Links: `/whenigrowup`, external: theweeklyadvertiser.com.au article.

### 4.3 `/post/st-joey-s-in-the-christmas-story`
**Title:** St Joey's in 'The Christmas Story' · Jul 14, 2024 (updated Jul 16, 2024) · 1 min read
> St Joseph's Primary school in Bombala NSW performed EPmusic's 'The Christmas Story' with donations from the audience going to Kenya Aid. Check out this article from the Catholic Voice that details their wonderful production experience.

Links: `/christmasmusical`, external: kenyaaid.org, catholicvoice.org.au article.

### 4.4 `/post/a-guide-to-running-auditions-and-casting-your-primary-school-musical`
**Title:** A Guide to Running Auditions and Casting your Primary School Musical · Jan 14, 2024 (updated Oct 24, 2024) · 5 min read
Long-form how-to guide. Sections: "1. Get everyone excited", "2. Prepare for the audition" (includes downloadable "Musical Audition Form Template .pdf", 53KB), "3. The Audition", "4. Casting". Includes Stanislavski quote "There are no small parts, only small actors". Cross-links to `/post/how-to-prepare-for-your-primary-school-production` and mentions "All EPmusic musicals come with free editable scripts". *(Full body preserved in crawl archive; ~1,400 words.)*

### 4.5 `/post/how-to-prepare-for-your-primary-school-production`
**Title (rendered H1):** Putting on a Primary School Production · Feb 28, 2024 (updated Apr 11, 2025) · 7 min read
> A Comprehensive Guide. Includes: assembling your team, creating a schedule, running rehearsals and much more!

Long-form how-to. Sections: "1. Sort the venue", "2. Assemble your team", plus scheduling/rehearsal content. Cross-links to the auditions guide and mentions free digital backdrops. *(Full body preserved in crawl archive; ~2,000 words.)*

---

## 5. Store product pages (Wix Stores)

All 11 product pages share a template: product image, H1 product name, price, quantity selector, **Add to Cart** button, **Buy now via PayPal** button, and this footer copy (verbatim):

> If you would prefer to pay directly via credit card or bank transfer please email us and request an invoice. Please specify how you would prefer to pay.
> Please note: due to the non-returnable nature of digital products, there are no refunds.
> \*If you would like to order a physical, ring-bound copy of the script, please let us know!

All have empty meta descriptions (see Flags). Prices from structured data (AUD): Musical Packages $250 ($200 Christmas), Choreography Videos $100, Additional PRL $35, Perusal Scripts $50.

### 5.1 It's A Jungle Out There - Musical Package — $250
> This package contains:
> A PDF file of the full script / An editable Word file of the full script / 13 Rehearsal Tracks (MP3) / 24 Performance Tracks (MP3) / Sheet music (lead sheets for all 13 songs) / A digital backdrop (JPEG) / Cover artwork that can be used on programs, posters, and other advertising material (PNG) / Performing rights licence for TWO performances (this will be emailed to you after purchase)
> \*If you would like to order a physical, ring-bound copy of the script, please let us know! It will be an additional $25.00 plus shipping.
> Performing rights licence:
> The licence lasts for EIGHTEEN MONTHS from the date of issue and entitles the class, group or school to give TWO performances of the above-named musical / If you will be performing the show more than twice, you will require an additional performing rights licence per extra performance at AU$35.00 each / For the purposes of this licence, a performance is defined as any presentation of the musical to a non-paying or paying audience of up to 800 people / If your audience is expected to exceed 800 people, please notify EPmusic as you will need to purchase an additional performing rights licence for AU$35.00

*(Detail page for this show says "Digital backdrops" plural with two named backdrops; product page says "A digital backdrop" singular — see Flags.)*

### 5.2 When I Grow Up - Musical Package — $250
Same structure. Contains: 11 Rehearsal Tracks / 27 Performance Tracks / Sheet music (lead sheets for all 11 songs) / **13 digital backdrops (JPEG)** / cover artwork / PRL for two performances. Physical script +$25.00.

### 5.3 The Prize - Musical Package — $250
Contains: 10 Rehearsal Tracks / 23 Performance Tracks / Sheet Music (lead sheets for all 10 songs) / 2 Digital Backdrops (JPEG) / cover artwork / PRL. Physical script +$25.00.

### 5.4 The Talent Show - Musical Package — $250
Contains: 11 Rehearsal Tracks / 27 Performance Tracks / "Sheet music - Lead sheets including melody, harmony, chords and lyrics (PDF)" / 8 digital backdrops (JPEG) / cover artwork / PRL. Physical script +$25.00.

### 5.5 The Christmas Story - Musical Package — $200
Contains: 11 Rehearsal Tracks / 12 Performance Tracks / Sheet Music (lead sheets for all 11 songs) / 5 digital backdrops (JPG) / cover artwork / PRL. **Physical script +$20.00** plus shipping.

### 5.6 It's a Jungle Out There - Choreography Videos — $100
> If choreography is not your strong suit, or if you'd just like to save some time, add 'It's a Jungle Out There - Choreography Video' to your musical purchase. Our talented co-choreographer, Elisa, will take you through each move for the 'It's a Jungle Out There' numbers in these instructional videos.

18 numbered videos (incl. Tutorial and Easy variants; includes "Mosquito Plague", which is not on the detail-page song list). "Choreography by Laura Evans and Elisa Polimeni-Das." Free with choreography or direction workshops.

### 5.7 When I Grow Up - Choreography Videos — $100
Elisa presents; 9 numbers listed. "Choreography by Laura Evans." Free with workshops.

### 5.8 The Prize - Choreography Videos — $100
Annabelle presents; all 10 numbers listed. Free with workshops.

### 5.9 The Talent Show - Choreography Videos — $100
Elisa presents; 9 numbers listed. "Choreography by Elisa Polimeni-Das and Prateek." Free with workshops. *(Sold in shop even though the Talent Show detail page says the videos "will soon be available" — see Flags.)*

### 5.10 Additional Performing Rights Licence — $35
> Each Complete Musical Package comes with a Performing Rights Licence which gives you permission to perform the musical TWICE to an audience. If you would like to perform the musical more than twice, you will require an additional Performing Rights Licence for each additional show.

Followed by full licence conditions (18-month validity; 800-person audience cap; $70.00 per performance if re-staged more than 12 months after issue; non-transferable; "An EPmusic Musical" endorsement required on advertising; photocopying allowed then destroyed; DVD recording/sale royalty-free; EPmusic may revoke licences). **The conditions text contains the literal placeholder "(INSERT NUMBER)" twice — see Flags.**

### 5.11 Perusal Scripts — $50
> Perusal copies of scripts are available for all of our musicals. The cost of the perusal copy will be subtracted from your total should you choose to go ahead with purchasing the musical. Once EPmusic has received the payment, a PDF file of the full script will be sent to you within 24 hours.

---

## 6. Payments & commerce observed

- Shop is **Wix Stores**; checkout runs through **Wix Cashier**. Product pages show **Add to Cart** and a **Buy now via PayPal** express button, plus copy offering invoice payment by credit card or bank transfer via email.
- **No Square integration is detectable in the served HTML** (no `squareup` scripts or references). The brief states payments are "Square embedded via Wix" — Square may sit behind Wix Payments invisibly, but the visible express option is PayPal. ⚑ **Confirm with the client which processor actually settles card payments before writing any checkout-adjacent copy or UI.** (No change recommended; redesign keeps Wix Stores checkout as-is.)
- No refunds policy stated on every product page ("due to the non-returnable nature of digital products, there are no refunds").

---

## 7. Buyer-persona gap analysis (current site vs. brief's UX rules)

| Rule | Current state |
|---|---|
| Price visible without click-through | Partially. Prices are on each musical's detail page and the shop grid, but **not** on the `/musicals` selection grid, and the home page mentions no numbers ("great prices"). |
| Writer/owner visible as a real person, first screen | No. Elisa appears only on `/ourteam` and `/workshops`; home page is anonymous ("From the team at EPmusic"). |
| Direct enquiry path on every page | Weak. Phone/email are in the home footer and contact page; other pages rely on nav → contact. Mailing-list strip is more prominent than the enquiry path. |
| Scannable musical selection (title, synopsis, cast, run time, ages) | No. `/musicals` grid is posters-only (one stray "Ages 8-12" line); all facts require click-through. Detail pages DO have a good fact panel. |
| No jargon / 5-second clarity | Mixed. "buy", "musicals" nav is plain; but "submissions" and "credits" sit in top nav aimed at non-buyers, home page opens with a long about-block, and lowercase-dot headings ("about.", "buy.") are a stylistic tic, not a comprehension aid. |
| Trust signals for school buyers | Strong raw material (13 testimonials, 64 client schools, "since 2017", licensing detail) but scattered across 4 pages and absent from the home page. |

---

## 8. Flags — ambiguities, inconsistencies, defects

**Pricing / product inconsistencies**
1. **Home-page copy is outdated:** "We currently have four exciting primary school musicals available for purchase, with a fifth one coming soon!" — five musicals are live on `/musicals` and in the shop.
2. **Talent Show choreography videos:** detail page says they "will soon be available for purchase" and has no Buy button, but the shop sells them now at $100.
3. **Physical script surcharge differs:** AU$25 for four shows, AU$20 for The Christmas Story (possibly intentional, but reads as an oversight next to identical copy).
4. **Jungle backdrops:** detail page lists two named backdrops ("Digital backdrops", plural); product page says "A digital backdrop (JPEG)" (singular).
5. **Talent Show hero cost line omits "sheet music"** while its own cost section and product page include it.
6. **Jungle choreography attribution varies:** detail page "Elisa, our talented co-choreographers" (grammar error); product page "Choreography by Laura Evans and Elisa Polimeni-Das"; team page credits Laura for Jungle. Talent Show product page credits "Elisa Polimeni-Das and Prateek" — "Prateek" appears nowhere else on the site (not on `/ourteam` or `/credits`).
7. **"(INSERT NUMBER)" placeholder** appears twice in the Additional Performing Rights Licence conditions on the live product page.
8. **Jungle choreography video list includes "Mosquito Plague"**, a number absent from the musical-numbers list on the detail page.

**Structural / technical**
9. **Duplicate `<title>`:** `/contact-8` reuses the shop page's title "Shop Primary School Musicals | EPmusic Primary School Musicals".
10. **`/credits` is missing from the sitemap** (nav-only). Blog listing SSR shows only 4 of 5 posts (auditions guide reachable via sitemap/cross-links only until client-side load).
11. **Product pages have empty meta descriptions** (all 11).
12. **Heading hierarchy is inverted/erratic:** fact-panel *labels* (Ages, Duration, Cost…) are H1s while values are H6s; multiple H1s per page (home header has two; `/ourclients` has an H1 mid-page); section headings are H2/H3/H4 inconsistently ("reviews." is H3, "musicals." is H2, detail sections are H4).
13. **Alt-text quality:** many meaningful images have filename alts ("IMG_3063.jpg", "Screenshot 2024-09-25 at 11.11.13 AM.png", "The Christmas Story Cover.png"), generic alts ("Primary School Musicals" ×6 on home), or no alt (Talent Show poster on `/musicals`, most shop thumbnails, several hero images).
14. **Fact-panel label drift:** "Featured Roles" vs "Feature Roles" (The Prize).
15. **URL slugs are inconsistent:** `/itsajungleoutthere`, `/whenigrowup`, `/christmasmusical` (no hyphens) vs `/the-prize`, `/the-talent-show` (hyphenated); `/contact-8` carries a Wix suffix; shop product slug for Jungle is a 9-word sentence slug.
16. **Workshops link fragmentation:** the sentence "We offer full day and half day workshops. Contact EPmusic…" is split into five separate links all pointing at `/contact-8`.
17. **Workshops geography mismatch:** meta description says "Melbourne Metropolitan area", body says "Victoria (Australia)"; home page also says Victoria.

**Content duplicates / orphans**
18. **`/ourclients` likely duplicate entries:** "St Mary's School, Newborough" + "St Mary's Primary School, Newborough"; "St John's Lutheran Primary School, Bundaberg" + "St John's Lutheran School, Bundaberg".
19. **Reviews duplicated across pages** (by design, but worth knowing for the rebuild): 4 of the reviews on `/reviews` also appear on `/whenigrowup`; The Prize review appears on both `/reviews` and `/the-prize`.
20. **`/credits` "Composer" heading has no name under it** in the rendered page.
21. **Laura has no role caption on `/ourteam`** (other three members have one).
22. **Typos preserved in live copy:** "euducator" (ourteam), "Kindess"/"alway" (the-prize meta), "receving"/"Ashely" (whenigrowup meta), "memborable" (videos meta), "Willam" (christmasmusical meta), "sneak peak" (the-prize), "Newbourough" (reviews attribution vs "Newborough" on ourclients).

**Payments**
23. **Square vs PayPal:** brief says Square-via-Wix; observable checkout is Wix Stores/Wix Cashier with PayPal express + manual invoice option. Needs client confirmation (no design impact if checkout stays on Wix).

---

## 9. Assets inventory (for the rebuild)

- **Show covers:** It's A Jungle Out There, When I Grow Up, The Prize, The Christmas Story, The Talent Show (all hosted on `static.wixstatic.com`).
- **Production photos:** home-page gallery (6 captioned), workshops (5), ourclients (1), submissions (1), blog thumbnails (4).
- **Headshots:** Elisa, Renata, Annabelle, Laura.
- **PDFs:** script samples ×6 (Jungle, WIGU ×2, Prize, Talent Show, Christmas Story), Performing Rights Licence ×2 variants, Musical Audition Form Template.
- **Video:** YouTube — WIGU trailer `LfQOkOwtEy8`, Jungle trailer `PDRdRy0yKnQ`, plus five more players on `/videos` and per-show trailers/samples (lazy-loaded).
- **Audio:** Wix audio players for song samples on each musical detail page (files hosted by Wix; will need re-export or direct linking in a rebuild).

---

## Addendum (23 Nov 2026): visual audit of the live site

Found while capturing screenshots for Mockup 5 (these are client-side widgets, so they were invisible to the HTML crawl):

24. **Entry popup.** A full-screen magenta "Welcome to EPmusic" mailing-list popup ("Enter your email address to receive discounts and updates!", buttons **Send** / **No thanks**) covers the home page on arrival. That's a first-impression barrier for the buyer persona; all mockups drop it in favour of the footer signup.
25. **Google reviews badge.** A floating widget shows **4.9 ★ from 8 Google reviews**. This is a strong trust signal not captured in §3. Mockup 5 surfaces it in the trust strip; the rebuild should confirm the live figure from the client's Google Business Profile at launch rather than hard-coding it.
26. **Visual identity in use:** teal `#2B7C74` / deep teal `#004D4E` header and section backgrounds; sage background on show pages; black block wordmark in a condensed sans with "Primary School Musicals" in Georgia; Georgia lowercase section headings ("about.", "contact."); gradient teal nav tabs with Georgia labels; colour-coded fact pills on show pages (green, dark green, dusty pink, maroon, mustard, brown). The mustard and pink pills use white text, which fails WCAG contrast.
