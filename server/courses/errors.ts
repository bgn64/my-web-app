/** Defines the course resource's public failure type without importing runtime infrastructure. */

export class CourseDetailsError extends Error
{
	constructor(message: string)
	{
		super(message);
		this.name = "CourseDetailsError";
	}
}
