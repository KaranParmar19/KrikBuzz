export interface PlayerProfile {
  name: string;
  role: 'batter' | 'allrounder' | 'keeper' | 'bowler';
  batting: number; // 0.6 - 1.2
  bowling: number; // 0.6 - 1.2
}

export interface TeamDefinition {
  name: string;
  players: PlayerProfile[];
}

/** Clearly fictional teams and players for the always-live demo match. */
export const MONSOON_XI: TeamDefinition = {
  name: 'Monsoon XI',
  players: [
    { name: 'Aarav Mehta', role: 'batter', batting: 1.15, bowling: 0.5 },
    { name: 'Rohan Nair', role: 'batter', batting: 1.12, bowling: 0.5 },
    { name: 'Dev Kulkarni', role: 'batter', batting: 1.18, bowling: 0.6 },
    { name: 'Ishaan Verma', role: 'keeper', batting: 1.05, bowling: 0.5 },
    { name: 'Vivaan Rao', role: 'allrounder', batting: 1.08, bowling: 0.98 },
    { name: 'Arjun Deshmukh', role: 'allrounder', batting: 0.98, bowling: 1.05 },
    { name: 'Siddharth Joshi', role: 'allrounder', batting: 0.9, bowling: 1.02 },
    { name: 'Pranav Iyer', role: 'bowler', batting: 0.72, bowling: 1.15 },
    { name: 'Karan Bhatia', role: 'bowler', batting: 0.68, bowling: 1.12 },
    { name: 'Nikhil Menon', role: 'bowler', batting: 0.64, bowling: 1.1 },
    { name: 'Tejas Patil', role: 'bowler', batting: 0.6, bowling: 1.08 },
  ],
};

export const HEATWAVE_XI: TeamDefinition = {
  name: 'Heatwave XI',
  players: [
    { name: 'Kabir Shah', role: 'batter', batting: 1.14, bowling: 0.5 },
    { name: 'Dhruv Kapoor', role: 'batter', batting: 1.12, bowling: 0.5 },
    { name: 'Yash Malhotra', role: 'batter', batting: 1.16, bowling: 0.55 },
    { name: 'Ananya Sengupta', role: 'keeper', batting: 1.06, bowling: 0.5 },
    { name: 'Ritesh Choudhary', role: 'allrounder', batting: 1.04, bowling: 1.0 },
    { name: 'Harsh Tiwari', role: 'allrounder', batting: 0.95, bowling: 1.08 },
    { name: 'Meera Krishnan', role: 'allrounder', batting: 0.92, bowling: 1.04 },
    { name: 'Vikram Gill', role: 'bowler', batting: 0.72, bowling: 1.16 },
    { name: 'Sameer Qureshi', role: 'bowler', batting: 0.66, bowling: 1.12 },
    { name: 'Surya Reddy', role: 'bowler', batting: 0.62, bowling: 1.1 },
    { name: 'Tanmay Banerjee', role: 'bowler', batting: 0.58, bowling: 1.08 },
  ],
};
