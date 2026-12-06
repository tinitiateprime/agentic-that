# Interview questions by kind of business

The "Let's set up your business" conversation reads this file. The owner picks
their kind of business from a dropdown, and AgenticThat asks that kind's
questions below, one at a time, without calling the AI. When the questions run
out, the "Meet <name>" preview is filled from the answers plus this kind's
details: who it's for, how posts sound, what to avoid, post topics and sample
posts. A small search over this file picks the tap-to-answer suggestions,
topics and sample posts that best match what the owner said.

## How to edit

- Each `## ` heading is one choice in the dropdown, in this order. The heading
  text is what the owner sees.
- `id` must be unique and stay the same once used. `type` is one of:
  restaurant, clothing, salon, fitness, shop, services, creator, brand, other.
  It sets how often and when posts go out.
- `keywords` help when the owner types their business instead of picking it
  (for example "dental clinic" finds Hospitals and clinics).
- Questions: `1. **field** — the question`. Each field can be asked once. The
  fields are: about, name, offerings, city, address, hours, whatsapp, phone,
  email, website, audience, voice, avoid, priceRange.
  - `hint:` an example answer shown in the box.
  - `answers:` answers to tap, separated by `;`. Put more than six and only
    the six that best match what the owner already said are shown.
  - `several: yes` lets the owner tap more than one answer.
  - `Short answer → longer text` saves the longer text when that answer is tapped.
- Sample posts: `- app, Day: text`. App is instagram, facebook, google,
  linkedin, x or youtube; Day is Mon to Sun. Keep each under 60 words. Use
  `{name}`, `{offering}`, `{offering2}`, `{offerings}`, `{city}` and `{hours}`
  for the owner's answers, with a fallback after `|`, like `{city|your area}`.
  Never write prices, offers, dates or phone numbers here.
- Keep at most nine questions per kind.

## Social media influencer (packages)

- id: influencer
- type: creator
- keywords: influencer, creator, content creator, blogger, vlogger, youtuber, instagrammer, reels, ugc, brand collaborations, sponsorships, packages, media kit
- example: Food and travel creator in Bengaluru offering reel and story packages for brands

### About them

- audience: Brands and agencies looking for a creator to promote them, and the followers who enjoy the content.
- voice: Upbeat and genuine, like the creator talking straight to camera. Short lines, real moments, no hard selling.
- avoid: Never invent follower counts, rates, brand names or results. Always say when a post is sponsored.

### Post topics

- Behind the scenes of a shoot
- Brand collaborations and results
- Tips from my niche
- What my packages include
- Day in my life
- Thank-you to my community
- Trending audio and challenges

### Questions

1. **about** — What do you make content about? Say it the way you'd tell a friend.
   - hint: Food and travel reels around Bengaluru
2. **name** — What name do people know you by online?
   - hint: Foodie Asha
3. **offerings** — What do your packages for brands include?
   - several: yes
   - answers: Instagram reel; Story set; YouTube video; Shorts; Product unboxing; UGC videos; Event appearance; Giveaway; Long-term ambassador; Blog review; Recipe or tutorial; Travel feature
4. **city** — Which city are you based in?
   - hint: Bengaluru
   - answers: I work from anywhere
5. **email** — Where should brands write to you about packages?
   - hint: collabs@foodieasha.in
   - answers: I'll add it later
6. **audience** — Who follows you the most?
   - several: yes
   - answers: Young people 18–30; Parents; Students; Food lovers; Travellers; Fitness fans; Fashion lovers; People in my city
7. **voice** — How do your posts sound?
   - answers:
     - Fun and lively → Fun and lively, full of energy, like talking to a friend on camera.
     - Calm and honest → Calm and honest, real opinions with no hype.
     - Funny → Light and funny, everyday jokes and relatable moments.
     - Polished and premium → Polished and premium, clean lines and a confident tone.

### Sample posts

- instagram, Mon: New week, new shoot! Here's a peek behind the camera while I make my next reel about {offering|my favourite finds}. Want to see the full video? Tell me in the comments. #behindthescenes #creatorlife
- instagram, Wed: Brands, here's what working with {name|me} looks like: {offerings|reels, stories and honest reviews}, made for people who actually watch till the end. Write to me to talk about a package that fits you. #collab #creator
- youtube, Thu: This week on the channel: everything I learned making content about {offering|what I love}. The good, the messy, and what I'd do differently. Watch it and tell me what you'd like next.
- facebook, Fri: Thank you for being here! Every comment and share helps {name|this little channel} grow. What should I make next? Drop your ideas below and I'll pick one for next week.
- x, Sat: Making content about {offering|what I love} from {city|wherever I am}. Brands and agencies: my packages are open. Reply or message me to talk.
- linkedin, Tue: Creators are small media companies. At {name|my channel} I plan, shoot and edit every piece myself, from {offerings|reels to stories}. If your brand wants honest content that people finish watching, let's talk.

## Educational institutions

- id: education
- type: services
- keywords: school, college, university, institute, academy, pre school, play school, kindergarten, cbse, icse, state board, degree, admissions, campus, students
- example: CBSE school in Whitefield, Bengaluru, for pre-primary to class 10

### About them

- audience: Parents choosing a school or college for their children, students, and alumni.
- voice: Warm, proud and trustworthy, like a principal speaking to parents. Clear and simple.
- avoid: Never invent results, ranks, fees, awards or admission dates. Never show children's faces or names without consent.

### Post topics

- Admissions open
- Classroom moments
- Student achievements
- Events and celebrations
- Meet our teachers
- Campus and facilities
- Tips for parents

### Questions

1. **about** — What kind of school or institute is it? Say it the way you'd tell a friend.
   - hint: CBSE school for pre-primary to class 10
2. **name** — What's it called?
   - hint: Green Valley Public School
3. **offerings** — Which classes or courses do you offer?
   - several: yes
   - answers: Pre-primary; Classes 1–5; Classes 6–10; Classes 11–12; Degree courses; Diploma courses; Entrance coaching; Sports; Music and dance; Day boarding; Hostel; School bus
4. **city** — Which area or city is it in?
   - hint: Whitefield, Bengaluru
5. **hours** — When can parents visit or call?
   - answers: Monday to Saturday, 9 am to 4 pm; Weekdays only; Mornings only; By appointment
6. **whatsapp** — What's the WhatsApp number for admissions enquiries?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who are you talking to most?
   - several: yes
   - answers: Parents of young children; Parents of teenagers; Students choosing a college; Working adults; Alumni

### Sample posts

- instagram, Mon: Monday mornings at {name|our school}: bright faces, busy classrooms and lots of questions. This is what learning looks like here. Come and see it for yourself. #schoollife #learning
- facebook, Tue: Admissions are open at {name|our school} for {offerings|the new academic year}. Parents, visit our campus in {city|your area}, meet our teachers and ask anything. Message us on WhatsApp to book a visit.
- google, Wed: Looking for a school in {city|your area}? At {name|our school}, we offer {offerings|classes for every age}. Visit us {hours|on any working day}, walk around the campus and talk to our teachers.
- instagram, Thu: Proud moment! Our students worked hard on this, and we couldn't be happier. Every small win counts at {name|our school}. Leave a cheer for them in the comments. #proudschool #students
- linkedin, Fri: At {name|our institute}, teachers make the difference. This week we're thanking the people who plan every lesson, stay back to help and never stop learning themselves. #education #teachers
- facebook, Sat: A tip for parents: ten minutes of reading together every evening builds a lifelong habit. What's your child reading this week? Share it below, we'd love to know.

## Educational trainers

- id: trainer
- type: services
- keywords: trainer, tutor, tuition, coaching, coach, teacher, classes, online classes, spoken english, ielts, exam prep, jee, neet, upsc, corporate training, workshop, skills, courses
- example: Spoken English and IELTS trainer in Hyderabad with online and weekend batches

### About them

- audience: Students and working professionals who want to learn a skill or clear an exam, and parents who choose classes for their children.
- voice: Encouraging and clear, like a favourite teacher. Simple tips, real examples, no jargon.
- avoid: Never guarantee marks, ranks, jobs or results. Never invent fees, batch dates or student names.

### Post topics

- Quick tips and lessons
- Student success stories
- New batches
- Common mistakes
- Questions students ask
- A day in my class
- Free resources

### Questions

1. **about** — What do you teach? Say it the way you'd tell a friend.
   - hint: Spoken English and IELTS for students and working people
2. **name** — What do your students call your classes?
   - hint: Speak Easy Academy
3. **offerings** — What do you offer?
   - several: yes
   - answers: One-on-one classes; Group batches; Online classes; Weekend batches; Crash courses; Mock tests; Doubt clearing; Study material; Corporate workshops; Demo class; School tuition; Exam coaching
4. **city** — Where do you teach?
   - hint: Ameerpet, Hyderabad
   - answers: Online only
5. **hours** — When do your classes run?
   - answers: Mornings and evenings; Weekends only; Evenings only; Flexible timings
6. **whatsapp** — What's your WhatsApp number for students to ask about classes?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who are your students?
   - several: yes
   - answers: School students; College students; Working professionals; Job seekers; Parents for their kids; Companies and teams

### Sample posts

- instagram, Mon: One small tip for this week from {name|my class}: practise for ten minutes every day instead of two hours once a week. Little and often wins. Save this for later! #learning #studytips
- facebook, Tue: New batch alert! At {name|our classes}, we are starting {offering|a new batch} soon in {city|online}. Small groups, lots of practice and doubts cleared every class. Message us on WhatsApp to join a demo class.
- instagram, Wed: The most common mistake my students make in {offering|their first week}? Trying to be perfect. Mistakes are how we learn. Tell me yours in the comments and I'll help. #teacher #learning
- linkedin, Thu: Training a team? At {name|our classes}, we run {offerings|practical, hands-on sessions} that people can use the very next day. Short, clear and built around your team's real work. Let's talk about what your team needs.
- google, Fri: Classes for {offering|every level} at {name|our centre} in {city|your area}. Timings: {hours|flexible}. Come for a demo class and see how we teach before you decide.
- youtube, Sat: Free lesson! In this video I walk you through {offering|one topic my students ask about most}, step by step. Pause, practise, and leave your questions below. I read every one.

## Gyms

- id: gym
- type: fitness
- keywords: gym, fitness, workout, crossfit, strength, weights, yoga, zumba, pilates, personal training, bodybuilding, functional training, studio
- example: Strength and CrossFit gym in Indiranagar, Bengaluru, with personal trainers

### About them

- audience: People nearby who want to get fit, lose weight or get stronger, from beginners to regulars.
- voice: Motivating and friendly, like a trainer who cheers you on. Short, energetic lines.
- avoid: Never promise weight loss or body results in a set time. No body shaming. Never invent fees, offers or before-and-after stories.

### Post topics

- Workout of the day
- Member transformations (with consent)
- Meet our trainers
- Classes and timings
- Form and safety tips
- Nutrition basics
- New member offers

### Questions

1. **about** — What kind of gym is it? Say it the way you'd tell a friend.
   - hint: Strength and CrossFit gym with personal trainers
2. **name** — What's your gym called?
   - hint: Iron House Fitness
3. **offerings** — What do members get?
   - several: yes
   - answers: Weights and machines; Personal training; Group classes; CrossFit; Yoga; Zumba; Cardio zone; Diet plans; Women-only batch; Steam and shower; Free trial; Kids' fitness
4. **city** — Which area or city is it in?
   - hint: Indiranagar, Bengaluru
5. **hours** — When are you open?
   - answers: 5 am to 10 pm every day; Mornings and evenings; Monday to Saturday; 24 hours
6. **whatsapp** — What's your WhatsApp number for people who want to join?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who trains with you most?
   - several: yes
   - answers: Beginners; Working people; College students; Women; Serious lifters; Seniors

### Sample posts

- instagram, Mon: Monday is for showing up. Today at {name|the gym}: {offering|a full-body workout} to start the week strong. Tag the friend who's coming with you tomorrow. #fitness #mondaymotivation
- facebook, Tue: Thinking of starting? Come in for a look around {name|our gym} in {city|your area}. Our trainers will show you the floor, answer your questions and help you plan your first week. Message us on WhatsApp.
- google, Wed: Open {hours|every day} at {name|our gym} in {city|your area}: {offerings|weights, classes and personal training}, with trainers who help beginners feel at home. Drop in and say hi at the front desk.
- instagram, Thu: Form check! Keep your back straight and your core tight on every squat. Better form beats heavier weight, every time. Save this for your next leg day. #gymtips #squat
- instagram, Fri: Meet the people behind the reps. Our trainers at {name|the gym} plan every class and check every form. Say hi next time you're in, and ask them anything. #trainers #fitfam
- youtube, Sat: A twenty-minute workout you can do at home this weekend, led by our coaches at {name|the gym}. No machines needed. Try it and tell us how it felt.

## Home food

- id: home-food
- type: restaurant
- keywords: home food, home kitchen, home chef, tiffin, dabba, meals, lunch box, catering, homemade, home baker, cakes, pickles, snacks, cloud kitchen, home made
- example: Home-cooked Andhra meals and tiffin service in HSR Layout, Bengaluru

### About them

- audience: Working people, students and families nearby who miss home-cooked food.
- voice: Warm and homely, like a mother calling you to the table. Simple words, a little mouth-watering.
- avoid: Never invent prices, offers or delivery times. No health or weight-loss claims about food.

### Post topics

- Today's menu
- From our kitchen
- Weekly specials
- Happy customers
- How we cook
- Order on WhatsApp

### Questions

1. **about** — What do you cook? Say it the way you'd tell a friend.
   - hint: Home-style Andhra meals and morning tiffin
2. **name** — What's your kitchen called?
   - hint: Amma's Kitchen
   - answers: It doesn't have a name yet
3. **offerings** — What are your best dishes or meals?
   - several: yes
   - answers: Lunch meals; Dinner meals; Morning tiffin; Monthly tiffin plan; Biryani; Snacks; Sweets; Cakes and bakes; Pickles and podis; Party orders; Diet meals; Weekend specials
4. **city** — Which area do you deliver to?
   - hint: HSR Layout and Koramangala
5. **hours** — When can people order?
   - answers: Lunch and dinner; Lunch only; Order a day before; Weekends only
6. **whatsapp** — What's your WhatsApp number for orders?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who orders from you most?
   - several: yes
   - answers: Office-goers; Students and bachelors; Families; Elderly people; Party hosts

### Sample posts

- instagram, Mon: Today in {name|our kitchen}: {offering|a fresh home-style meal}, cooked this morning the way it's made at home. Order on WhatsApp before it runs out. #homefood #homemade
- facebook, Tue: Missing home food? At {name|our kitchen}, we cook {offerings|fresh meals every day} and deliver around {city|your area}. Orders open {hours|every day}. Message us on WhatsApp to order.
- instagram, Wed: From our stove to your table. Here's how we make {offering|our most loved dish}: fresh ingredients, no shortcuts, lots of love. Would you like the recipe? #homecooking #fromourkitchen
- google, Thu: Home-cooked {offering|meals} from {name|our kitchen}, delivered around {city|your area}. Order {hours|a day ahead} on WhatsApp and we'll cook it fresh for you.
- facebook, Fri: Thank you to everyone who ordered this week! Your messages make our day. What should we cook as this weekend's special? Tell us below.
- instagram, Sat: Weekend special at {name|our kitchen}: {offering2|something a little extra}, only on Saturday and Sunday. Message us early to book your plate. #weekendspecial #homefood

## Women's apparel

- id: womens-apparel
- type: clothing
- keywords: women's wear, womens clothing, apparel, boutique, kurtas, sarees, lehenga, ethnic wear, western wear, dresses, fashion, designer, tailoring, blouses
- example: Women's ethnic wear boutique in Jaipur with handblock-printed kurtas and sarees

### About them

- audience: Women who care about style, comfort and fit, shopping nearby and online.
- voice: Stylish and friendly, like a boutique owner who loves putting an outfit together for you.
- avoid: Never invent prices, discounts or stock. No body shaming. Never use other brands' photos or names.

### Post topics

- New arrivals
- Outfit ideas and styling tips
- Festive and wedding looks
- Customer looks
- How it's made
- Fabric and care tips

### Questions

1. **about** — What do you sell? Say it the way you'd tell a friend.
   - hint: Handblock-printed kurtas, sarees and festive sets
2. **name** — What's your shop or label called?
   - hint: Neel Boutique
3. **offerings** — What are your best sellers?
   - several: yes
   - answers: Kurtas and kurta sets; Sarees; Lehengas; Salwar suits; Dresses; Tops and tunics; Co-ord sets; Blouses; Dupattas; Custom tailoring; Bridal wear; Plus sizes
4. **city** — Where is your shop, or do you sell online?
   - hint: Malviya Nagar, Jaipur
   - answers: Online only
5. **hours** — When are you open?
   - answers: Every day, 11 am to 9 pm; Monday to Saturday; By appointment; Online, any time
6. **whatsapp** — What's your WhatsApp number for orders and questions?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who shops with you most?
   - several: yes
   - answers: College girls; Working women; Brides and families; Mothers; Women who shop online

### Sample posts

- instagram, Mon: Just in at {name|our boutique}: {offering|new pieces} you'll want to wear all week. Which one would you pick? Tell us in the comments, or message us on WhatsApp to see more. #newarrivals #womenswear
- instagram, Wed: One piece, three looks. Style your {offering|favourite kurta} with jeans for college, a dupatta for the office, and jhumkas for an evening out. Save this for later! #styletips #outfitideas
- facebook, Thu: Getting ready for a wedding or festival? Visit {name|our boutique} in {city|town} and we'll help you find {offering2|the right outfit}. Open {hours|every day}.
- google, Fri: At {name|our boutique}, we have {offerings|kurtas, sarees and festive wear} for every occasion. Visit us in {city|town} {hours|any day} to try them on, or message us on WhatsApp to order.
- instagram, Sat: Our customers wear it best! Thank you for sharing your looks with us. Send us a photo in your {name|boutique} outfit and we might feature you next. #customerlove #ootd
- youtube, Sun: How our {offering|pieces} are made, from the first sketch to the last stitch. Watch the hands that make every piece at {name|our boutique}.

## Hospitals and clinics

- id: hospital
- type: services
- keywords: hospital, clinic, doctor, medical, healthcare, nursing home, dental, dentist, eye, physiotherapy, diagnostics, lab, pharmacy, multispeciality, maternity, paediatric, emergency
- example: 50-bed multispeciality hospital in Mysuru with 24-hour emergency care

### About them

- audience: Patients and families nearby looking for care they can trust.
- voice: Caring, calm and clear, like a good doctor explaining things simply.
- avoid: Never promise cures or results. Never give personal medical advice in posts. Never share patient names, photos or stories without written consent. Never invent fees, doctor names or numbers.

### Post topics

- Health tips
- Meet our doctors
- Our departments
- Health camps and awareness days
- Patient care at our hospital
- When to see a doctor

### Questions

1. **about** — What kind of hospital or clinic is it? Say it the way you'd tell a friend.
   - hint: Multispeciality hospital with 24-hour emergency care
2. **name** — What's it called?
   - hint: Sunrise Hospital
3. **offerings** — Which departments or services do you have?
   - several: yes
   - answers: 24-hour emergency; General medicine; Paediatrics; Gynaecology and maternity; Orthopaedics; Cardiology; Dental care; Eye care; Physiotherapy; Lab and diagnostics; Pharmacy; Health check-ups
4. **city** — Which area or city is it in?
   - hint: Vijayanagar, Mysuru
5. **hours** — When are you open?
   - answers: Open 24 hours; 9 am to 9 pm; OPD mornings and evenings; By appointment
6. **phone** — What number should patients call to book or ask?
   - hint: +91 821 412 3456
   - answers: I'll add it later
7. **audience** — Who comes to you most?
   - several: yes
   - answers: Families nearby; Mothers and children; Senior citizens; Working people; Patients from nearby towns

### Sample posts

- facebook, Mon: Health tip of the week from {name|our doctors}: drink water through the day, not only when you're thirsty. Small habits protect your health. Share this with someone who needs the reminder.
- google, Tue: At {name|our hospital}, we offer {offerings|care for the whole family} in {city|your area}. Open {hours|every day}. Call us to book a visit or ask a question.
- instagram, Wed: Meet the team behind your care. Our doctors and nurses at {name|the hospital} work every day to make each visit calm and clear. Thank you, team! #healthcare #doctors
- facebook, Thu: When should you see a doctor about a fever? If it lasts more than three days, is very high, or comes with breathing trouble, don't wait. Our {offering|team} at {name|the hospital} is here to help.
- instagram, Fri: Inside {name|our hospital}: clean rooms, kind people and the care you'd want for your own family. Have a question about our {offering2|services}? Ask us in the comments. #patientcare
- linkedin, Sat: Good care is teamwork. At {name|our hospital} in {city|town}, doctors, nurses and staff work together around {offerings|every department} so patients feel looked after from the first visit.

## CPAs and accountants

- id: cpa
- type: services
- keywords: cpa, accountant, chartered accountant, ca, accounting, bookkeeping, tax, tax filing, gst, payroll, audit, compliance, income tax, firm
- example: CPA firm helping small businesses with bookkeeping, payroll and tax filing

### About them

- audience: Small business owners, freelancers and families who want their taxes and books handled right.
- voice: Clear, calm and trustworthy, like an advisor who explains money without jargon.
- avoid: Never give personal tax advice in posts. Never promise refunds or savings. Never invent deadlines, fees or client names.

### Post topics

- Tax tips
- Deadlines to remember
- Common mistakes
- Questions clients ask
- How we help small businesses
- Meet our team

### Questions

1. **about** — What do you help clients with? Say it the way you'd tell a friend.
   - hint: Bookkeeping, payroll and tax filing for small businesses
2. **name** — What's your firm called?
   - hint: Patel & Rao CPAs
3. **offerings** — Which services do you offer?
   - several: yes
   - answers: Individual tax returns; Business tax returns; Bookkeeping; Payroll; GST filing; Audits; Company registration; Financial planning; Tax notices help; Virtual CFO; Accounting software setup; Year-round advice
4. **city** — Where is your office, or do you work online?
   - hint: Downtown Austin
   - answers: Online, clients anywhere
5. **hours** — When can clients reach you?
   - answers: Monday to Friday, 9 to 6; Weekdays and Saturday mornings; By appointment; Longer hours in tax season
6. **email** — Where should new clients write to you?
   - hint: hello@patelrao.com
   - answers: I'll add it later
7. **audience** — Who are your clients?
   - several: yes
   - answers: Small businesses; Freelancers; Salaried people; Families; Startups; Doctors and professionals

### Sample posts

- linkedin, Mon: A simple habit that saves small businesses hours at tax time: keep receipts in one folder and reconcile your books every month. Our team at {name|our firm} helps owners set this up so year-end is calm.
- facebook, Tue: Not sure which papers you need for your tax return? At {name|our firm}, we help with {offerings|tax, bookkeeping and payroll}. Write to us and we'll send you a simple checklist to get started.
- google, Wed: At {name|our firm}, we offer {offerings|accounting and tax services} in {city|your area}. Office hours: {hours|weekdays}. Book a time to talk about what you need.
- linkedin, Thu: The question we hear most from new clients: "Should I do my own books?" It depends on your time and how complex your business is. Here's how we help owners decide at {name|our firm}.
- instagram, Fri: Three common tax mistakes: mixing personal and business spending, missing receipts, and leaving it to the last week. Save this and share it with a business owner friend. #taxtips #smallbusiness
- x, Sat: Running a small business? Monthly bookkeeping beats a year-end scramble every time. At {name|our firm}, we can help you get there.

## Auto care and repair

- id: auto
- type: services
- keywords: auto, car, bike, garage, workshop, mechanic, car service, car wash, detailing, tyres, denting, painting, two-wheeler, scooter, repair, ac repair, battery
- example: Multi-brand car service and repair workshop in Pune with pickup and drop

### About them

- audience: Car and bike owners nearby who want honest, quick service.
- voice: Honest and practical, like a trusted mechanic who explains what's wrong in plain words.
- avoid: Never invent prices, offers or repair times. Never criticise other garages or car brands.

### Post topics

- Car care tips
- Before and after
- Services we offer
- Inside our workshop
- Seasonal checks
- Happy customers

### Questions

1. **about** — What do you fix or service? Say it the way you'd tell a friend.
   - hint: Multi-brand car service and repair with pickup and drop
2. **name** — What's your garage called?
   - hint: Speedy Auto Care
3. **offerings** — Which services do you offer?
   - several: yes
   - answers: General service; Engine repair; Denting and painting; Car wash; Detailing and polish; Tyres and alignment; Battery; AC repair; Bike service; Insurance claims; Pickup and drop; Roadside help
4. **city** — Which area or city is it in?
   - hint: Baner, Pune
5. **hours** — When are you open?
   - answers: Monday to Saturday, 9 am to 7 pm; Every day; Sunday half day; 24-hour roadside help
6. **whatsapp** — What's your WhatsApp number for bookings?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who comes to you most?
   - several: yes
   - answers: Car owners; Bike and scooter riders; Taxi and fleet owners; Families; Office-goers

### Sample posts

- instagram, Mon: Before and after! This one came in for {offering|a full service} and left looking and running like new. Swipe to see the difference. #carcare #beforeandafter
- facebook, Tue: Quick tip from {name|our mechanics}: check your tyre pressure once a week. It saves fuel, keeps you safe and makes your tyres last longer. Need a check? Drop by.
- google, Wed: At {name|our garage}, we do {offerings|car service and repairs} in {city|your area}. Open {hours|six days a week}. Message us on WhatsApp to book a slot.
- instagram, Thu: A day inside {name|our workshop}: engines open, tools out and every car checked twice before it goes home. Ask us anything about your car in the comments. #mechanic #garage
- facebook, Fri: Long drive this weekend? Get your brakes, oil and tyres checked first. Our team at {name|the garage} can look over your car quickly so you travel worry-free.
- youtube, Sat: Watch our mechanics walk through {offering|a regular service}, step by step, and what each check means for your car.

## Restaurants

- id: restaurant
- type: restaurant
- keywords: restaurant, cafe, café, dine in, eatery, bar, bistro, dhaba, food court, biryani, pizza, bakery, sweets, mess, canteen, takeaway, delivery
- example: South Indian restaurant in Koramangala, Bengaluru, known for ghee roast dosa

### About them

- audience: Families, office-goers and food lovers who live or work nearby.
- voice: Warm and inviting, like the owner greeting regulars at the door. Simple words, a little mouth-watering.
- avoid: Never invent prices, offers or opening hours. No health claims about food. Never criticise other restaurants.

### Post topics

- Dish of the day
- Behind the kitchen
- Festival specials
- Happy customers and reviews
- Our story and our people
- Order and book on WhatsApp

### Questions

1. **about** — What kind of food do you serve? Say it the way you'd tell a friend.
   - hint: South Indian breakfast and meals, famous for ghee roast dosa
2. **name** — What's your restaurant called?
   - hint: Annapoorna Tiffins
3. **offerings** — What are your best dishes?
   - several: yes
   - answers: Breakfast; Lunch thali; Biryani; Dosa; Pizza; Burgers; Chinese; North Indian curries; Desserts; Coffee and tea; Family combos; Party orders
4. **city** — Which area or city are you in?
   - hint: Koramangala, Bengaluru
5. **hours** — When are you open?
   - answers: Every day, 7 am to 11 pm; Lunch and dinner; Breakfast and lunch; Closed on Mondays
6. **whatsapp** — What's your WhatsApp number for orders and bookings?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who eats with you most?
   - several: yes
   - answers: Families; Office-goers; College students; Tourists; Food lovers

### Sample posts

- instagram, Mon: Fresh off the stove at {name|our kitchen}: {offering|today's favourite}, made the way our regulars love it. Who's coming for lunch? Tag a friend. #foodie #dishoftheday
- facebook, Tue: Planning dinner with the family? At {name|our restaurant}, we serve {offerings|good food for everyone} in {city|your area}, open {hours|every day}. Message us on WhatsApp to book a table or order.
- google, Wed: Hungry in {city|the area}? Visit {name|us} for {offerings|fresh food made every day}. We're open {hours|every day}. Order on WhatsApp or drop in.
- instagram, Thu: Behind the kitchen door: our cooks start early so every plate of {offering|food} comes out fresh and hot. Here's a little peek at how it's made. #behindthescenes #kitchen
- facebook, Fri: Thank you to everyone who visited this week! Your smiles and reviews mean everything to us. What should be next week's special? Tell us below.
- x, Sat: Weekend plans? Come for {offering2|our weekend favourite} at {name|our place} in {city|town}. See you soon!

## Hostels

- id: hostel
- type: other
- keywords: hostel, pg, paying guest, ladies hostel, working women hostel, working professionals, backpackers, dorm, dormitory, co-living, student housing, boys hostel, girls hostel, rooms, stay, accommodation, budget stay
- example: Girls' PG hostel near Electronic City, Bengaluru, with food and Wi-Fi

### About them

- audience: Students, working professionals and travellers looking for a safe, comfortable and affordable place to stay.
- voice: Friendly and reassuring, like a warden who looks after everyone. Simple and honest.
- avoid: Never invent rent, offers or availability. Never post residents' photos or names without consent. Never promise things the hostel doesn't have.

### Post topics

- Rooms and facilities
- Food at our hostel
- Life at the hostel
- Safety and security
- Nearby places
- Beds available

### Questions

1. **about** — What kind of hostel is it? Say it the way you'd tell a friend.
   - hint: Girls' PG near Electronic City with food and Wi-Fi
2. **name** — What's your hostel called?
   - hint: Comfort Stay PG
3. **offerings** — What do residents get?
   - several: yes
   - answers: Single rooms; Sharing rooms; Dorm beds; AC rooms; Three meals a day; Wi-Fi; Laundry; Housekeeping; CCTV and security; Power backup; Hot water; Common lounge
4. **city** — Where is it? A landmark nearby helps.
   - hint: Near Infosys gate, Electronic City
5. **hours** — When can people visit to see the rooms?
   - answers: Any time, 9 am to 8 pm; Weekends; Call before visiting; Check-in any time
6. **whatsapp** — What's your WhatsApp number for room enquiries?
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who stays with you most?
   - several: yes
   - answers: College students; Working women; Working men; IT professionals; Travellers and backpackers

### Sample posts

- instagram, Mon: A peek inside {name|our hostel}: clean rooms, {offering|everything you need} and a friendly bunch of people to come home to. Message us on WhatsApp to come and see it. #hostellife #pg
- facebook, Tue: Looking for a place to stay near {city|your college or office}? At {name|our hostel}, we offer {offerings|rooms, food and Wi-Fi}. Visit {hours|any day} and see the rooms for yourself.
- google, Wed: {name|Our hostel} near {city|town} has {offerings|comfortable rooms and good food}. Visiting hours: {hours|every day}. Message us on WhatsApp to check if a bed is free.
- instagram, Thu: Home food, away from home. Here's what's cooking at {name|the hostel} today. Residents, what's your favourite meal of the week? #hostelfood #pglife
- facebook, Fri: Your safety comes first at {name|our hostel}: {offering2|security, CCTV and a warden on site}. Parents are always welcome to visit and see how we look after everyone.
- x, Sat: Moving to {city|the city} for college or work? At {name|our hostel}, we have a room waiting for you. Message us to visit.

## Something else

- id: other
- type: other
- keywords: business, shop, store, service, company
- example: Pet grooming and boarding in Kochi

### About them

- audience: Customers who need what the business offers.
- voice: Friendly, clear and helpful.
- avoid: Never invent prices, offers, facts or reviews.

### Post topics

- What we offer
- Tips
- Happy customers
- Behind the scenes
- Our story and our people

### Questions

1. **about** — What does your business do? Say it the way you'd tell a friend.
   - hint: Pet grooming and boarding
2. **name** — What's your business called?
   - hint: Happy Paws
   - answers: It doesn't have a name yet
3. **offerings** — What are the main things you sell or offer?
   - several: yes
   - hint: Your 3 or 4 best sellers
4. **city** — Which area or city are you in?
   - hint: Kakkanad, Kochi
5. **hours** — When are you open?
   - answers: Every day; Monday to Saturday; Mornings only; Evenings only; By appointment
6. **whatsapp** — What's your WhatsApp number? Customers can order or ask there.
   - hint: +91 98450 12345
   - answers: I'll add it later
7. **audience** — Who usually buys from you?
   - several: yes
   - answers: Families nearby; Office-goers; Students; Everyone in the area

### Sample posts

- instagram, Mon: A new week at {name|our place}! Here's a look at {offering|what we do best}, made with care for every customer. Have a question? Ask us in the comments. #smallbusiness #local
- facebook, Tue: Looking for {offering|something good} in {city|your area}? At {name|our place}, we offer {offerings|what you need}. Message us on WhatsApp and we'll help you right away.
- google, Wed: Find {name|us} in {city|your area}, open {hours|every day}. Come and see {offerings|what we offer}, or message us on WhatsApp with any question.
- instagram, Thu: Behind the scenes at {name|our business}: the small things we do every day so you get the best. Thank you for supporting a local business! #behindthescenes
- facebook, Fri: Thank you to every customer who came by this week. Your kind words keep us going. Tell us what you'd like to see from us next!
