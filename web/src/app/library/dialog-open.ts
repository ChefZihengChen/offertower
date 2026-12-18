// Is any dialog of the app on the screen? (The big-company pop-up waits while another one is open.) Imports nothing, so a plain Node
// test can load it. The swipe cards' keys that used to live beside it are gone with the cards (DEC-017).
export const dialogOpen = (doc: Pick<Document, "querySelector"> = document) => !!doc.querySelector('[role="dialog"]');
