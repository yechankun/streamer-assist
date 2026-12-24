"use strict";

// Every number that bounds cost or time, in one place. None of them describes
// what a film should look like. Raise them when models get cheaper or better.
module.exports={limits:{
  films:3,            // different concepts proposed from one source
  seconds:[60,120],   // length asked for when the user does not say
  longest:600,        // seconds a single film may be asked to last
  rounds:2,           // times a finished film goes back with a viewer's notes
  turns:80,           // exchanges in one conversation before it is stopped
  together:3,         // films made at the same time
  frames:64,          // pictures on one contact sheet
  pictures:12,        // sheets and sound graphs in one reply
  still:10,           // seconds between pictures in the overview of the source
}};
