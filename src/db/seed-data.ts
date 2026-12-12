import type { Profile } from './people.js';

// Fictional demo residents. Nothing here refers to a real person, and none of
// them has a phone number (the demo resident's number comes from configuration).

export interface CheckIn {
  mood: number; // 1 (low) to 5 (great)
  sleep: string;
  meals: string;
  pain: string;
  medicationTaken: 'yes' | 'no' | 'unknown';
  socialContact: string;
}

export interface SeedCall {
  daysAgo: number;
  durationS: number;
  summary: string;
  checkin: CheckIn;
}

export interface SeedNote {
  daysAgo: number;
  text: string;
}

export interface SeedAlert {
  daysAgo: number;
  level: 'attention' | 'urgent';
  reason: string;
  quote: string;
}

export interface SeedResident {
  fullName: string;
  timezone: string;
  defaultCallTime: string; // local HH:MM
  verificationAnswer: string; // birth year
  profile: Profile;
  rollingSummary: string;
  openItems: string[];
  calls: SeedCall[]; // most recent first
  notes: SeedNote[];
  alerts: SeedAlert[];
  usesDemoPhone?: boolean;
}

export const SEED_RESIDENTS: SeedResident[] = [
  {
    fullName: 'Margaret Ellis',
    timezone: 'America/New_York',
    defaultCallTime: '10:00',
    verificationAnswer: '1945',
    usesDemoPhone: true,
    profile: {
      preferredName: 'Margaret',
      age: 81,
      livingSituation: 'Widow, lives alone in a two-storey house with a vegetable garden',
      conditions: ['Osteoarthritis in the right knee', 'High blood pressure'],
      medications: [
        { name: 'Lisinopril 10 mg', times: ['08:00'] },
        { name: 'Acetaminophen 500 mg as needed for knee pain', times: [] },
      ],
      interests: ['Gardening (tomatoes and dahlias)', 'Crossword puzzles', 'Her church choir'],
      contacts: [
        { name: 'Susan Ellis', relation: 'Daughter, calls on Sundays' },
        { name: 'Carol Webb', relation: 'Neighbour who brings the mail in' },
      ],
    },
    rollingSummary:
      'Margaret has had a sore right knee for about three days and has been taking the stairs slowly. She was cheerful and proud that her tomato seedlings are coming up. She skipped her walk to the mailbox on Tuesday because of the knee. Her daughter Susan is visiting this Saturday.',
    openItems: [
      'Right knee pain for about 3 days, ask whether it is better and whether the stairs are easier',
      'Tomato seedlings need moving outside once the weather warms',
      'Daughter Susan visiting on Saturday',
    ],
    calls: [
      {
        daysAgo: 1,
        durationS: 412,
        summary:
          'Margaret said her knee still aches when she climbs the stairs, about a 4 out of 10. She took acetaminophen last night. She spent the morning repotting tomato seedlings and was in good spirits.',
        checkin: {
          mood: 4,
          sleep: 'Slept about 6 hours, woke once because of the knee',
          meals: 'Oatmeal and tea for breakfast, soup for lunch',
          pain: 'Right knee 4/10, worse on stairs',
          medicationTaken: 'yes',
          socialContact: 'Chatted with neighbour Carol over the fence',
        },
      },
      {
        daysAgo: 3,
        durationS: 355,
        summary:
          'Margaret mentioned her knee started hurting after kneeling in the garden bed. She is resting it and using a cushion. Looking forward to her daughter visiting on Saturday.',
        checkin: {
          mood: 4,
          sleep: 'Slept well, about 7 hours',
          meals: 'Ate three meals, made a vegetable stir-fry',
          pain: 'Right knee 3/10 after gardening',
          medicationTaken: 'yes',
          socialContact: 'Phone call with her daughter Susan on Sunday',
        },
      },
      {
        daysAgo: 6,
        durationS: 298,
        summary:
          'A relaxed check-in. Margaret has started dahlia seeds on the sunroom windowsill and finished a hard crossword. She went to choir practice on Wednesday.',
        checkin: {
          mood: 5,
          sleep: 'About 7 hours',
          meals: 'Regular meals, enjoyed a pot roast',
          pain: 'None reported',
          medicationTaken: 'yes',
          socialContact: 'Church choir practice',
        },
      },
    ],
    notes: [
      {
        daysAgo: 2,
        text: 'Margaret prefers morning calls before 11:00 and likes to hear about the garden first. Ask about the knee gently; she tends to play it down.',
      },
    ],
    alerts: [],
  },
  {
    fullName: 'Harold Brooks',
    timezone: 'America/Chicago',
    defaultCallTime: '09:30',
    verificationAnswer: '1949',
    profile: {
      preferredName: 'Harold',
      age: 77,
      livingSituation: 'Lives with his wife Joan in a single-storey home',
      conditions: ['Recovering from left hip replacement surgery', 'Type 2 diabetes'],
      medications: [
        { name: 'Metformin 500 mg', times: ['08:00', '19:00'] },
        { name: 'Apixaban 2.5 mg', times: ['08:00', '20:00'] },
      ],
      interests: ['Watching the Cubs', 'Woodworking', 'Fishing with his grandson'],
      contacts: [
        { name: 'Joan Brooks', relation: 'Wife' },
        { name: 'Tom Brooks', relation: 'Son, drives him to physical therapy' },
      ],
    },
    rollingSummary:
      'Harold is two weeks into recovery from hip replacement surgery and is walking with a walker. He is determined to do his physical therapy exercises but gets frustrated by how slow progress feels. He is eating well and Joan keeps an eye on his pills.',
    openItems: [
      'Physical therapy session on Thursday, ask how it went',
      'Doing his hip exercises twice a day, check he is keeping it up',
    ],
    calls: [
      {
        daysAgo: 2,
        durationS: 330,
        summary:
          'Harold finished his morning exercises and walked to the end of the hallway twice with the walker. He is annoyed at needing help with his socks but joked about it. Pain is manageable.',
        checkin: {
          mood: 4,
          sleep: 'Slept on his back as instructed, about 6 hours',
          meals: 'Eggs and toast, sandwich, a good dinner Joan cooked',
          pain: 'Left hip 3/10, stiff in the morning',
          medicationTaken: 'yes',
          socialContact: 'Son Tom visited and they watched the game',
        },
      },
      {
        daysAgo: 4,
        durationS: 281,
        summary:
          'Harold was a little down about not being able to get into his workshop. He agreed to look through woodworking plans while he recovers. Joan was at his side helping with the pill organizer.',
        checkin: {
          mood: 3,
          sleep: 'Restless, about 5 hours',
          meals: 'Ate lightly, small appetite',
          pain: 'Left hip 4/10',
          medicationTaken: 'yes',
          socialContact: 'Only Joan, a neighbour dropped off a casserole',
        },
      },
    ],
    notes: [],
    alerts: [],
  },
  {
    fullName: 'Ruth Okafor',
    timezone: 'America/Los_Angeles',
    defaultCallTime: '11:00',
    verificationAnswer: '1957',
    profile: {
      preferredName: 'Ruth',
      age: 67,
      livingSituation: 'Lives alone in an apartment near her former school',
      conditions: ['Mild memory loss, under observation', 'Mild hypothyroidism'],
      medications: [{ name: 'Levothyroxine 50 mcg', times: ['07:00'] }],
      interests: ['Reading mystery novels', 'Tutoring neighbourhood children in maths', 'Baking banana bread'],
      contacts: [
        { name: 'Adaeze Okafor', relation: 'Sister, phones every evening' },
        { name: 'Mr. Patel', relation: 'Upstairs neighbour who checks in' },
      ],
    },
    rollingSummary:
      'Ruth, a retired maths teacher, is sharp and funny but sometimes loses track of the day or whether she has eaten. Sticky notes around her kitchen help. She loved telling the story of a former student who visited. She has been forgetting her appointment dates.',
    openItems: [
      'Neurology appointment next Wednesday at 2 pm, remind her gently',
      'Ask whether she remembers having breakfast and taking her thyroid pill',
      'Former student Daniel visited, ask how it went',
    ],
    calls: [
      {
        daysAgo: 1,
        durationS: 390,
        summary:
          'Ruth was in good form and described a visit from a former student, Daniel, who is now a teacher himself. She was unsure whether she had taken her morning pill, so we talked through her pill box together; it was empty for today.',
        checkin: {
          mood: 4,
          sleep: 'About 8 hours',
          meals: 'Toast at 9, unsure about lunch',
          pain: 'None reported',
          medicationTaken: 'yes',
          socialContact: 'Visit from former student Daniel, evening call with her sister',
        },
      },
      {
        daysAgo: 3,
        durationS: 260,
        summary:
          'Ruth repeated a story from the day before but was warm and engaged. She baked banana bread for Mr. Patel upstairs. She asked me to remind her about her appointment next week.',
        checkin: {
          mood: 4,
          sleep: 'Slept well',
          meals: 'Cereal, leftovers, banana bread',
          pain: 'None reported',
          medicationTaken: 'unknown',
          socialContact: 'Shared banana bread with the upstairs neighbour',
        },
      },
      {
        daysAgo: 5,
        durationS: 244,
        summary:
          'Ruth was confused about the day of the week for a moment but corrected herself using her wall calendar. She is reading a new mystery and wanted to guess the culprit with me.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Ate lunch and dinner',
          pain: 'None reported',
          medicationTaken: 'yes',
          socialContact: 'Sister phoned in the evening',
        },
      },
    ],
    notes: [
      {
        daysAgo: 4,
        text: 'Ruth responds well to routines and to being asked about her day in small steps. Avoid quizzing her; offer the date and day naturally.',
      },
    ],
    alerts: [],
  },
  {
    fullName: 'Luis Ramirez',
    timezone: 'America/Denver',
    defaultCallTime: '10:30',
    verificationAnswer: '1956',
    profile: {
      preferredName: 'Luis',
      age: 68,
      livingSituation: 'Lives with his daughter Elena and two grandchildren',
      conditions: ['Recovering from pneumonia', 'COPD, mild'],
      medications: [
        { name: 'Amoxicillin-clavulanate 875 mg (course ends this week)', times: ['08:00', '20:00'] },
        { name: 'Albuterol inhaler as needed', times: [] },
      ],
      interests: ['Cooking family recipes', 'Salsa music', 'Teaching his grandson guitar'],
      contacts: [
        { name: 'Elena Ramirez', relation: 'Daughter, lives with him' },
        { name: 'Dr. Haddad', relation: 'Primary care physician' },
      ],
    },
    rollingSummary:
      'Luis is about ten days out from the start of pneumonia and getting stronger. His cough is lessening and he can walk to the mailbox without getting short of breath. He misses cooking and is eager to get back in the kitchen. He finishes his antibiotics this week.',
    openItems: [
      'Antibiotic course finishes Friday, check he completes it',
      'Follow-up chest X-ray appointment next Monday',
      'Ask how his breathing is on the stairs and at night',
    ],
    calls: [
      {
        daysAgo: 1,
        durationS: 318,
        summary:
          'Luis reported his cough is much looser and he slept through the night. He walked around the block with his grandson. He asked when he can start cooking again and was reminded to check with Dr. Haddad.',
        checkin: {
          mood: 4,
          sleep: 'Slept through, about 8 hours',
          meals: 'Good appetite, ate chicken soup Elena made',
          pain: 'Slight chest tightness when coughing, 2/10',
          medicationTaken: 'yes',
          socialContact: 'Grandchildren home from school, guitar lesson',
        },
      },
      {
        daysAgo: 4,
        durationS: 275,
        summary:
          'Luis was tired and a bit short of breath after climbing the stairs but said he was improving. He is taking his antibiotics with meals. Elena has been bringing him tea.',
        checkin: {
          mood: 3,
          sleep: 'Woke twice coughing, about 6 hours',
          meals: 'Ate half portions',
          pain: 'Chest tightness 3/10',
          medicationTaken: 'yes',
          socialContact: 'Family at home',
        },
      },
    ],
    notes: [],
    alerts: [],
  },
  {
    fullName: 'Walter Kim',
    timezone: 'America/Los_Angeles',
    defaultCallTime: '15:00',
    verificationAnswer: '1961',
    profile: {
      preferredName: 'Walter',
      age: 64,
      livingSituation: 'Lives alone; his wife passed away two years ago',
      conditions: ['Mild depression, not currently treated', 'High cholesterol'],
      medications: [{ name: 'Atorvastatin 20 mg', times: ['21:00'] }],
      interests: ['Chess', 'Old jazz records', 'Walking at the harbour'],
      contacts: [
        { name: 'Grace Kim', relation: 'Sister, lives in another state, phones weekly' },
        { name: 'Dr. Lopez', relation: 'Primary care physician' },
      ],
    },
    rollingSummary:
      'Walter lives alone and has been speaking less and sounding flatter on each call over the past week. He has stopped his harbour walks and is skipping meals. He deflects questions about how he feels with short answers. He is still willing to talk about jazz records.',
    openItems: [
      'Mood trending down over the last three calls, ask gently how he is sleeping and eating',
      'Has not been to the harbour or his chess club recently',
      'Sister Grace has not called this week, check in on contact with people',
    ],
    calls: [
      {
        daysAgo: 1,
        durationS: 190,
        summary:
          'Walter gave short answers and sounded tired. He said there is no point in going out when nobody is waiting at home. He brightened briefly when asked about a Coltrane record. Flagged for the coordinator.',
        checkin: {
          mood: 2,
          sleep: 'Up at 3 am and could not get back to sleep',
          meals: 'Skipped breakfast, a sandwich for dinner',
          pain: 'None reported',
          medicationTaken: 'unknown',
          socialContact: 'No visitors or calls since the weekend',
        },
      },
      {
        daysAgo: 3,
        durationS: 215,
        summary:
          'Walter said he has not felt like going to chess club. He stayed home and listened to records. He changed the subject when asked about his sister.',
        checkin: {
          mood: 3,
          sleep: 'About 5 hours',
          meals: 'Toast and coffee, a bowl of noodles',
          pain: 'None reported',
          medicationTaken: 'yes',
          socialContact: 'Brief chat with the mail carrier',
        },
      },
      {
        daysAgo: 6,
        durationS: 310,
        summary:
          'Walter talked about walking by the harbour and a game of chess he won. He was warm and chatty. He mentioned that the house is quiet in the evenings.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Regular meals',
          pain: 'None reported',
          medicationTaken: 'yes',
          socialContact: 'Chess club on Thursday',
        },
      },
    ],
    notes: [
      {
        daysAgo: 1,
        text: 'Walter responds better to music and chess than to direct questions about feelings. Keep calls unhurried and let him lead. The coordinator should consider a visit or a call from his sister.',
      },
    ],
    alerts: [
      {
        daysAgo: 1,
        level: 'attention',
        reason: 'Low mood trending down over three calls, isolation, disrupted sleep and meals',
        quote: "There's no point going out when nobody is waiting for me at home.",
      },
    ],
  },
  {
    fullName: 'Denise Park',
    timezone: 'America/New_York',
    defaultCallTime: '08:30',
    verificationAnswer: '1937',
    profile: {
      preferredName: 'Denise',
      age: 88,
      livingSituation: 'Lives alone in a senior apartment building with an on-site manager',
      conditions: ['Congestive heart failure, stable', 'Atrial fibrillation', 'Mild arthritis in the hands'],
      medications: [
        { name: 'Furosemide 20 mg', times: ['08:00'] },
        { name: 'Metoprolol 25 mg', times: ['08:00', '20:00'] },
        { name: 'Warfarin 2 mg', times: ['18:00'] },
      ],
      interests: ['Knitting baby blankets for the hospital', 'Birdwatching from her balcony', 'Game shows'],
      contacts: [
        { name: 'Grace Park-Lewis', relation: 'Granddaughter, handles her pharmacy refills' },
        { name: 'Mr. Alvarez', relation: 'Building manager' },
      ],
    },
    rollingSummary:
      'Denise is bright and talkative but has missed her evening pills several times this week because she gets absorbed in knitting or her game shows. Her hands are stiff and she struggles with the pill bottle caps. She has no new swelling or breathlessness.',
    openItems: [
      'Missed evening metoprolol and warfarin on two nights, ask about last night',
      'Her pill bottle caps are hard to open, mention to her granddaughter or the pharmacy',
      'Ask about ankle swelling and breathing',
    ],
    calls: [
      {
        daysAgo: 1,
        durationS: 340,
        summary:
          'Denise said she was not sure she took her evening pills and could not remember if she had her warfarin. She was watching a game show and lost track of time. No swelling and no breathlessness. She was reminded to ask her clinician what to do about a missed dose.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Tea and toast, a TV dinner',
          pain: 'Stiff hands, 3/10',
          medicationTaken: 'no',
          socialContact: 'Chatted with Mr. Alvarez in the lobby',
        },
      },
      {
        daysAgo: 3,
        durationS: 295,
        summary:
          'Denise finished a knitted blanket for the hospital and was proud. She admitted she missed her evening pills the night before because she dozed off in her chair.',
        checkin: {
          mood: 5,
          sleep: 'Dozed in the chair, about 6 hours total',
          meals: 'Ate three meals',
          pain: 'Stiff hands, 2/10',
          medicationTaken: 'no',
          socialContact: 'Granddaughter Grace visited for lunch',
        },
      },
      {
        daysAgo: 5,
        durationS: 270,
        summary:
          'Denise spotted a cardinal on her balcony and described it in detail. She took her morning pills with her tea. Evening doses were not discussed.',
        checkin: {
          mood: 5,
          sleep: 'About 8 hours',
          meals: 'Good appetite',
          pain: 'None reported',
          medicationTaken: 'yes',
          socialContact: 'Phone call with a friend from church',
        },
      },
    ],
    notes: [],
    alerts: [],
  },
];
