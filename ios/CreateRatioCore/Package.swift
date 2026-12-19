// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CreateRatioCore",
    platforms: [
        .iOS("18.0"),
        .macOS("15.0")
    ],
    products: [
        .library(
            name: "CreateRatioCore",
            targets: ["CreateRatioCore"]
        )
    ],
    targets: [
        .target(
            name: "CreateRatioCore"
        ),
        .testTarget(
            name: "CreateRatioCoreTests",
            dependencies: ["CreateRatioCore"]
        )
    ]
)
