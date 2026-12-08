/*
  Warnings:

  - A unique constraint covering the columns `[event_id,athlete_id,manager_id]` on the table `feedback` will be added. If there are existing duplicate values, this will fail.

  Nothing in the app writes Feedback before #348, so it only fails on data inserted by hand.
  Each NULL counts as different: orphaned Feedback (Event or Manager deleted) never collides.
*/
-- CreateIndex
CREATE UNIQUE INDEX "feedback_event_id_athlete_id_manager_id_key" ON "feedback"("event_id", "athlete_id", "manager_id");
