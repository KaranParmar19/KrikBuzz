export interface PlayerProfile {
  name: string;
  role: 'batter' | 'allrounder' | 'keeper' | 'bowler';
  batting: number; // 0.6 - 1.2
  bowling: number; // 0.6 - 1.2
}

export interface TeamDefinition {
  name: string;
  code: string;
  players: PlayerProfile[];
}

export const INDIA_XI: TeamDefinition = {
  name: 'India',
  code: 'IND',
  players: [
    { name: 'Rohit Sharma', role: 'batter', batting: 1.18, bowling: 0.5 },
    { name: 'Yashasvi Jaiswal', role: 'batter', batting: 1.14, bowling: 0.5 },
    { name: 'Virat Kohli', role: 'batter', batting: 1.2, bowling: 0.55 },
    { name: 'Suryakumar Yadav', role: 'batter', batting: 1.19, bowling: 0.5 },
    { name: 'Rishabh Pant', role: 'keeper', batting: 1.12, bowling: 0.5 },
    { name: 'Hardik Pandya', role: 'allrounder', batting: 1.1, bowling: 1.04 },
    { name: 'Ravindra Jadeja', role: 'allrounder', batting: 0.98, bowling: 1.08 },
    { name: 'Axar Patel', role: 'allrounder', batting: 0.94, bowling: 1.08 },
    { name: 'Kuldeep Yadav', role: 'bowler', batting: 0.68, bowling: 1.16 },
    { name: 'Jasprit Bumrah', role: 'bowler', batting: 0.64, bowling: 1.2 },
    { name: 'Arshdeep Singh', role: 'bowler', batting: 0.6, bowling: 1.13 },
  ],
};

export const AUSTRALIA_XI: TeamDefinition = {
  name: 'Australia',
  code: 'AUS',
  players: [
    { name: 'Travis Head', role: 'batter', batting: 1.19, bowling: 0.6 },
    { name: 'Mitchell Marsh', role: 'allrounder', batting: 1.14, bowling: 0.95 },
    { name: 'Josh Inglis', role: 'keeper', batting: 1.1, bowling: 0.5 },
    { name: 'Glenn Maxwell', role: 'allrounder', batting: 1.15, bowling: 1.0 },
    { name: 'Marcus Stoinis', role: 'allrounder', batting: 1.06, bowling: 1.02 },
    { name: 'Tim David', role: 'batter', batting: 1.11, bowling: 0.5 },
    { name: 'Matthew Wade', role: 'keeper', batting: 0.96, bowling: 0.5 },
    { name: 'Pat Cummins', role: 'bowler', batting: 0.82, bowling: 1.16 },
    { name: 'Mitchell Starc', role: 'bowler', batting: 0.74, bowling: 1.17 },
    { name: 'Adam Zampa', role: 'bowler', batting: 0.62, bowling: 1.15 },
    { name: 'Josh Hazlewood', role: 'bowler', batting: 0.6, bowling: 1.16 },
  ],
};

export const SOUTH_AFRICA_XI: TeamDefinition = {
  name: 'South Africa',
  code: 'SA',
  players: [
    { name: 'Quinton de Kock', role: 'keeper', batting: 1.16, bowling: 0.5 },
    { name: 'Reeza Hendricks', role: 'batter', batting: 1.08, bowling: 0.5 },
    { name: 'Aiden Markram', role: 'allrounder', batting: 1.12, bowling: 0.92 },
    { name: 'Heinrich Klaasen', role: 'batter', batting: 1.2, bowling: 0.5 },
    { name: 'David Miller', role: 'batter', batting: 1.15, bowling: 0.5 },
    { name: 'Tristan Stubbs', role: 'batter', batting: 1.1, bowling: 0.6 },
    { name: 'Marco Jansen', role: 'allrounder', batting: 0.88, bowling: 1.12 },
    { name: 'Keshav Maharaj', role: 'bowler', batting: 0.74, bowling: 1.1 },
    { name: 'Kagiso Rabada', role: 'bowler', batting: 0.7, bowling: 1.18 },
    { name: 'Anrich Nortje', role: 'bowler', batting: 0.62, bowling: 1.15 },
    { name: 'Tabraiz Shamsi', role: 'bowler', batting: 0.58, bowling: 1.12 },
  ],
};

export const MI_XI: TeamDefinition = {
  name: 'Mumbai Indians',
  code: 'MI',
  players: [
    { name: 'Rohit Sharma', role: 'batter', batting: 1.17, bowling: 0.5 },
    { name: 'Ishan Kishan', role: 'keeper', batting: 1.11, bowling: 0.5 },
    { name: 'Suryakumar Yadav', role: 'batter', batting: 1.2, bowling: 0.5 },
    { name: 'Tilak Varma', role: 'batter', batting: 1.12, bowling: 0.6 },
    { name: 'Hardik Pandya', role: 'allrounder', batting: 1.1, bowling: 1.04 },
    { name: 'Tim David', role: 'batter', batting: 1.1, bowling: 0.5 },
    { name: 'Naman Dhir', role: 'allrounder', batting: 0.96, bowling: 0.88 },
    { name: 'Mitchell Santner', role: 'allrounder', batting: 0.86, bowling: 1.12 },
    { name: 'Trent Boult', role: 'bowler', batting: 0.66, bowling: 1.17 },
    { name: 'Jasprit Bumrah', role: 'bowler', batting: 0.64, bowling: 1.2 },
    { name: 'Deepak Chahar', role: 'bowler', batting: 0.72, bowling: 1.1 },
  ],
};

export const CSK_XI: TeamDefinition = {
  name: 'Chennai Super Kings',
  code: 'CSK',
  players: [
    { name: 'Ruturaj Gaikwad', role: 'batter', batting: 1.16, bowling: 0.5 },
    { name: 'Devon Conway', role: 'batter', batting: 1.14, bowling: 0.5 },
    { name: 'Rachin Ravindra', role: 'allrounder', batting: 1.11, bowling: 0.94 },
    { name: 'Shivam Dube', role: 'allrounder', batting: 1.14, bowling: 0.88 },
    { name: 'Ravindra Jadeja', role: 'allrounder', batting: 1.0, bowling: 1.1 },
    { name: 'MS Dhoni', role: 'keeper', batting: 1.08, bowling: 0.5 },
    { name: 'Sam Curran', role: 'allrounder', batting: 0.95, bowling: 1.06 },
    { name: 'Ravichandran Ashwin', role: 'allrounder', batting: 0.82, bowling: 1.12 },
    { name: 'Noor Ahmad', role: 'bowler', batting: 0.62, bowling: 1.14 },
    { name: 'Matheesha Pathirana', role: 'bowler', batting: 0.58, bowling: 1.18 },
    { name: 'Khaleel Ahmed', role: 'bowler', batting: 0.6, bowling: 1.1 },
  ],
};
