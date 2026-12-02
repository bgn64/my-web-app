/** Prepares reusable course scorecards through the authenticated course resource API. */

import "server-only";

import { getDb } from "../db";
import { requireSession } from "../accounts/queries";
import { loadCourseScorecard } from "./_internal/course-hydration";
import type { CourseScorecard } from "../../shared/courses/types";

export async function requireCourseScorecard(courseId: number): Promise<CourseScorecard>
{
	await requireSession();

	if (!Number.isSafeInteger(courseId) || courseId < 1 || courseId > 2147483647)
	{
		throw new Error("Invalid course.");
	}

	return loadCourseScorecard(getDb(), courseId);
}
