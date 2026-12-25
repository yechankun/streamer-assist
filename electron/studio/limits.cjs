"use strict";

// Every number that bounds cost or time, in one place. None of them describes
// what a film should look like. Raise them when models get cheaper or better.
module.exports={limits:{
  choices:4,          // concepts offered at a time
  offered:12,         // offered concepts kept with a recording
  films:3,            // chosen concepts made in one go
  seconds:[60,120],   // length asked for when the user does not say
  longest:600,        // seconds a single film may be asked to last
  reference:600,      // seconds a film to edit like may last
  rounds:2,           // times a finished film goes back with a viewer's notes
  patience:1,         // the same for a connection that takes much longer to answer
  turns:80,           // exchanges in one conversation before it is stopped
  together:3,         // films made at the same time
  searches:16,        // web searches for how such videos are edited now
  shown:30,           // kept trends described in full to the AI; the rest by name
  frames:64,          // pictures on one contact sheet
  pictures:12,        // sheets and sound graphs in one reply
  listen:300,         // seconds of the broadcast that may be listened to before concepts are offered
  still:10,           // seconds between pictures in the overview of the source
  steps:6,            // things done lately that are shown while a job runs
  handle:2,           // spare seconds kept on both sides of a clip handed to an editor
  stretch:600,        // seconds of the recording one such clip may span
  tracks:6,           // tracks of overlapping clips in the project handed over
}};
