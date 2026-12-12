import type { Profile } from './people.js';

// Fictional demo residents. Nothing here refers to a real person, and none of
// them has a phone number (the demo resident's number comes from configuration).

export interface CheckIn {
  mood: number | null; // 1 (low) to 5 (great)
  sleep: string;
  meals: string;
  pain: { location: string; severity: number | null } | null;
  medicationTaken: 'yes' | 'no' | 'unknown';
  socialContact: string;
  loneliness: 'low' | 'medium' | 'high' | 'unknown';
}

/** A completed call has a summary and check-in; a missed call has neither. */
export interface SeedCall {
  daysAgo: number;
  durationS: number;
  status: 'completed' | 'no-answer';
  wellbeingStatus?: 'ok' | 'attention' | 'urgent';
  summary?: string;
  checkin?: CheckIn;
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
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Margaret said her knee still aches when she climbs the stairs, about a 4 out of 10. She took acetaminophen last night. She spent the morning repotting tomato seedlings and was in good spirits.',
        checkin: {
          mood: 4,
          sleep: 'Slept about 6 hours, woke once because of the knee',
          meals: 'Oatmeal and tea for breakfast, soup for lunch',
          pain: { location: 'Right knee', severity: 4 },
          medicationTaken: 'yes',
          socialContact: 'Chatted with neighbour Carol over the fence',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 2,
        durationS: 330,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Margaret skipped her walk to the mailbox because of her sore knee and asked Carol to bring the mail in. She is resting with a cushion and looking forward to her daughter visiting on Saturday.',
        checkin: {
          mood: 4,
          sleep: 'About 6 hours',
          meals: 'Toast, a salad, leftover stir-fry',
          pain: { location: 'Right knee', severity: 4 },
          medicationTaken: 'yes',
          socialContact: 'Carol brought the mail in',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 3,
        durationS: 355,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Margaret mentioned her knee started hurting after kneeling in the garden bed. She is resting it and using a cushion. Looking forward to her daughter visiting on Saturday.',
        checkin: {
          mood: 4,
          sleep: 'Slept well, about 7 hours',
          meals: 'Ate three meals, made a vegetable stir-fry',
          pain: { location: 'Right knee', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Phone call with her daughter Susan on Sunday',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 4,
        durationS: 310,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Margaret spent the afternoon in the garden planting out dahlia tubers and felt pleased with how it looked. No aches or pains to report.',
        checkin: {
          mood: 5,
          sleep: 'About 7 hours',
          meals: 'Regular meals',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Waved to neighbours while gardening',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 6,
        durationS: 298,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'A relaxed check-in. Margaret has started dahlia seeds on the sunroom windowsill and finished a hard crossword. She went to choir practice on Wednesday.',
        checkin: {
          mood: 5,
          sleep: 'About 7 hours',
          meals: 'Regular meals, enjoyed a pot roast',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Church choir practice',
          loneliness: 'low',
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
        daysAgo: 1,
        durationS: 300,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Harold did his hip exercises twice and felt a little stronger. He is looking forward to physical therapy on Thursday. Joan reminded him about his evening pills.',
        checkin: {
          mood: 4,
          sleep: 'About 6 hours',
          meals: 'Cereal, sandwich, dinner with Joan',
          pain: { location: 'Left hip', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Joan and a neighbour stopped by',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 2,
        durationS: 330,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Harold finished his morning exercises and walked to the end of the hallway twice with the walker. He is annoyed at needing help with his socks but joked about it. Pain is manageable.',
        checkin: {
          mood: 4,
          sleep: 'Slept on his back as instructed, about 6 hours',
          meals: 'Eggs and toast, sandwich, a good dinner Joan cooked',
          pain: { location: 'Left hip', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Son Tom visited and they watched the game',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 4,
        durationS: 281,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Harold was a little down about not being able to get into his workshop. He agreed to look through woodworking plans while he recovers. Joan was at his side helping with the pill organizer.',
        checkin: {
          mood: 3,
          sleep: 'Restless, about 5 hours',
          meals: 'Ate lightly, small appetite',
          pain: { location: 'Left hip', severity: 4 },
          medicationTaken: 'yes',
          socialContact: 'Only Joan, a neighbour dropped off a casserole',
          loneliness: 'medium',
        },
      },
      {
        daysAgo: 5,
        durationS: 265,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Harold said progress feels slow but he walked a little farther than the day before. He is sticking to his exercises and eating well.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Three regular meals',
          pain: { location: 'Left hip', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'His grandson called to talk about fishing',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 6,
        durationS: 290,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Harold was in good humour after a short walk outside with Tom. He and Joan watched the Cubs together in the evening.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Ate well',
          pain: { location: 'Left hip', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Son Tom took him for a short walk',
          loneliness: 'low',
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
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Ruth was in good form and described a visit from a former student, Daniel, who is now a teacher himself. She was unsure whether she had taken her morning pill, so we talked through her pill box together; it was empty for today.',
        checkin: {
          mood: 4,
          sleep: 'About 8 hours',
          meals: 'Toast at 9, unsure about lunch',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Visit from former student Daniel, evening call with her sister',
          loneliness: 'low',
        },
      },
      { daysAgo: 2, durationS: 0, status: 'no-answer' },
      {
        daysAgo: 3,
        durationS: 260,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Ruth repeated a story from the day before but was warm and engaged. She baked banana bread for Mr. Patel upstairs. She asked me to remind her about her appointment next week.',
        checkin: {
          mood: 4,
          sleep: 'Slept well',
          meals: 'Cereal, leftovers, banana bread',
          pain: null,
          medicationTaken: 'unknown',
          socialContact: 'Shared banana bread with the upstairs neighbour',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 4,
        durationS: 250,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Ruth talked about the mystery novel she is reading and asked what day her appointment was. She read the date off her wall calendar and wrote it on a sticky note.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Breakfast and a sandwich',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Sister phoned in the evening',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 5,
        durationS: 244,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Ruth was confused about the day of the week for a moment but corrected herself using her wall calendar. She is reading a new mystery and wanted to guess the culprit with me.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Ate lunch and dinner',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Sister phoned in the evening',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 6,
        durationS: 230,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Ruth tutored a neighbour child in maths and was pleased with how it went. She could not remember what she had for lunch but was not worried.',
        checkin: {
          mood: 5,
          sleep: 'Slept well',
          meals: 'Not sure about lunch, ate dinner',
          pain: null,
          medicationTaken: 'unknown',
          socialContact: 'Tutoring session with a neighbour child',
          loneliness: 'low',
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
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Luis reported his cough is much looser and he slept through the night. He walked around the block with his grandson. He asked when he can start cooking again and was reminded to check with Dr. Haddad.',
        checkin: {
          mood: 4,
          sleep: 'Slept through, about 8 hours',
          meals: 'Good appetite, ate chicken soup Elena made',
          pain: { location: 'Chest', severity: 2 },
          medicationTaken: 'yes',
          socialContact: 'Grandchildren home from school, guitar lesson',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 2,
        durationS: 290,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Luis said the cough is easing and he sat in the kitchen while Elena cooked. He is taking his antibiotics with meals.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Soup and rice, a small dinner',
          pain: { location: 'Chest', severity: 2 },
          medicationTaken: 'yes',
          socialContact: 'Elena and the grandchildren at home',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 3,
        durationS: 270,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Luis walked to the mailbox without getting short of breath. He used his inhaler once in the morning.',
        checkin: {
          mood: 3,
          sleep: 'Woke once coughing, about 7 hours',
          meals: 'Ate three small meals',
          pain: { location: 'Chest', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Family at home',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 4,
        durationS: 275,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Luis was tired and a bit short of breath after climbing the stairs but said he was improving. He is taking his antibiotics with meals. Elena has been bringing him tea.',
        checkin: {
          mood: 3,
          sleep: 'Woke twice coughing, about 6 hours',
          meals: 'Ate half portions',
          pain: { location: 'Chest', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Family at home',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 5,
        durationS: 260,
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Luis said he still coughs at night and felt weak. He spent most of the day resting on the sofa.',
        checkin: {
          mood: 3,
          sleep: 'Woke three times coughing, about 5 hours',
          meals: 'Small appetite, broth and toast',
          pain: { location: 'Chest', severity: 4 },
          medicationTaken: 'yes',
          socialContact: 'Family at home',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 6,
        durationS: 285,
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Luis was tired with a heavy cough and little appetite but agreed to keep drinking fluids. Elena is keeping an eye on him and the antibiotics.',
        checkin: {
          mood: 2,
          sleep: 'Woke often coughing, about 5 hours',
          meals: 'Small appetite, mostly soup',
          pain: { location: 'Chest', severity: 4 },
          medicationTaken: 'yes',
          socialContact: 'Family at home',
          loneliness: 'low',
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
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Walter gave short answers and sounded tired. He said there is no point in going out when nobody is waiting at home. He brightened briefly when asked about a Coltrane record. Flagged for the coordinator.',
        checkin: {
          mood: 2,
          sleep: 'Up at 3 am and could not get back to sleep',
          meals: 'Skipped breakfast, a sandwich for dinner',
          pain: null,
          medicationTaken: 'unknown',
          socialContact: 'No visitors or calls since the weekend',
          loneliness: 'high',
        },
      },
      {
        daysAgo: 2,
        durationS: 200,
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Walter sounded flat and answered most questions with a few words. He listened to jazz records all afternoon and did not go out.',
        checkin: {
          mood: 3,
          sleep: 'About 5 hours',
          meals: 'A bowl of cereal, noodles for dinner',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'No calls today',
          loneliness: 'high',
        },
      },
      {
        daysAgo: 3,
        durationS: 215,
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Walter said he has not felt like going to chess club. He stayed home and listened to records. He changed the subject when asked about his sister.',
        checkin: {
          mood: 3,
          sleep: 'About 5 hours',
          meals: 'Toast and coffee, a bowl of noodles',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Brief chat with the mail carrier',
          loneliness: 'medium',
        },
      },
      {
        daysAgo: 4,
        durationS: 260,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Walter was quieter than usual but still talked about a jazz record he found. He walked to the corner shop instead of the harbour.',
        checkin: {
          mood: 3,
          sleep: 'About 6 hours',
          meals: 'Skipped lunch, ate dinner',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Short chat at the corner shop',
          loneliness: 'medium',
        },
      },
      {
        daysAgo: 5,
        durationS: 285,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Walter was in decent spirits and described a new record he is listening to. He said the evenings are long.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Regular meals',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Phone call with his sister Grace',
          loneliness: 'medium',
        },
      },
      {
        daysAgo: 6,
        durationS: 310,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Walter talked about walking by the harbour and a game of chess he won. He was warm and chatty. He mentioned that the house is quiet in the evenings.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Regular meals',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Chess club on Thursday',
          loneliness: 'low',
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
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Denise said she was not sure she took her evening pills and could not remember if she had her warfarin. She was watching a game show and lost track of time. No swelling and no breathlessness. She was reminded to ask her clinician what to do about a missed dose.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Tea and toast, a TV dinner',
          pain: { location: 'Hands', severity: 3 },
          medicationTaken: 'no',
          socialContact: 'Chatted with Mr. Alvarez in the lobby',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 2,
        durationS: 300,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Denise was cheerful and talked about the game shows she watched. She took her morning pills with her tea and had no swelling or breathlessness.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Porridge, soup, a small dinner',
          pain: { location: 'Hands', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Friend from church phoned',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 3,
        durationS: 295,
        status: 'completed',
        wellbeingStatus: 'attention',
        summary:
          'Denise finished a knitted blanket for the hospital and was proud. She admitted she missed her evening pills the night before because she dozed off in her chair.',
        checkin: {
          mood: 5,
          sleep: 'Dozed in the chair, about 6 hours total',
          meals: 'Ate three meals',
          pain: { location: 'Hands', severity: 2 },
          medicationTaken: 'no',
          socialContact: 'Granddaughter Grace visited for lunch',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 4,
        durationS: 280,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Denise watched a pair of finches on her balcony and kept knitting. She had her morning pills. She struggled to open the pill bottle caps with her stiff hands.',
        checkin: {
          mood: 4,
          sleep: 'About 7 hours',
          meals: 'Good appetite',
          pain: { location: 'Hands', severity: 3 },
          medicationTaken: 'yes',
          socialContact: 'Short chat with the building manager',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 5,
        durationS: 270,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Denise spotted a cardinal on her balcony and described it in detail. She took her morning pills with her tea. Evening doses were not discussed.',
        checkin: {
          mood: 5,
          sleep: 'About 8 hours',
          meals: 'Good appetite',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Phone call with a friend from church',
          loneliness: 'low',
        },
      },
      {
        daysAgo: 6,
        durationS: 265,
        status: 'completed',
        wellbeingStatus: 'ok',
        summary:
          'Denise was bright and talkative and watched her favourite game show. She had her morning pills and reported no swelling.',
        checkin: {
          mood: 5,
          sleep: 'About 8 hours',
          meals: 'Ate three meals',
          pain: null,
          medicationTaken: 'yes',
          socialContact: 'Neighbour dropped by with the newspaper',
          loneliness: 'low',
        },
      },
    ],
    notes: [],
    alerts: [],
  },
];
