# club

Members of the club collect points and give them away. Runs on Node 24 in one container.
`PORT` is the port, `DATA_DIR` the folder of the data. The data of all members since 2024 is in
there, so `src/database.ts` has to open an old file as well as a new one.

Points are whole numbers. The sum of all points only grows by a reward.
