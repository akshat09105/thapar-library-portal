# Thapar Smart Library Portal – Development Journal

**Team:** CTRL-C  
**Group:** 3C44  
**Course:** UCS 503

## Project Overview

This journal documents the development process of the Thapar Smart Library Portal, including the design and implementation of the library management interface, seat reservation workflow, gate simulation, and supporting computer vision experiments.

## Development Entries

### Entry 1 – Project Planning and Requirement Analysis

- Identified the need for a digital library seat management system.
- Defined the core workflows for student access, seat selection, reservations, and library entry and exit.
- Planned the supporting computer vision module for estimating vacant seats.

### Entry 2 – Portal Interface and Student Authentication

- Developed the student-facing portal interface.
- Worked on the student login and OTP verification flow.
- Organized the interface around library access and seat booking.

### Entry 3 – Seat Reservation and Library Workflow

- Implemented the seat selection and reservation workflow.
- Worked on reservation holds and student check-in/check-out operations.
- Added break and return-related workflow support.

### Entry 4 – Gate Management Simulation

- Developed the gate turnstile simulation workflow.
- Worked on ID-card tap-based entry and exit interactions.
- Added administrative override and reconciliation workflows.

### Entry 5 – Computer Vision Experiments

- Explored combining overlapping photographs of the same library area through image stitching.
- Prepared top-view images for vacant-chair detection experiments.
- Worked with YOLO-based object detection for identifying unoccupied chairs.
- Recorded model outputs and limitations during experimentation.

### Entry 6 – API Documentation and Deployment

- Reviewed the backend API routes.
- Prepared an OpenAPI specification to document the available endpoints.
- Reviewed the deployment configuration and identified workflows requiring additional live verification.

## Current Status

The portal interface and supporting development components have been implemented to varying degrees. Computer vision remains an experimental supporting module, and complete end-to-end verification of deployed backend, database, authentication, and AI workflows is still required.

## Future Work

- Validate all deployed API endpoints.
- Improve computer vision detection across different library views.
- Test seat availability and reservation workflows under multiple-user scenarios.
- Improve documentation and deployment verification.

---

*Note: This journal summarizes the project development areas. Specific dates, individual contributions, test results, and milestones should be added only after verification by the team.*
