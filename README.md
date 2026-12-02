# Backyard Connect

Backyard Connect is a planned, self-hostable TypeScript toolkit for private, real-time communication between two browsers. It uses WebRTC data channels to carry application messages.

- **Core** provides peer transport for applications that supply their own signaling.
- **Rooms** lets an owner invite a guest to a private room on one deployment.
- **Federation** lets users on independently hosted deployments connect using a Smart Room Code.

Application developers choose the connection module that fits their app. The design supports independent hosting without a central Backyard-operated service.

The project is in the planning stage. See [BACKYARD_CONTEXT.md](BACKYARD_CONTEXT.md) for the architecture, roadmap, and development workflow.

Licensed under the [MIT License](LICENSE).
