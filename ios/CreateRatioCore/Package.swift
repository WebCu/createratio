// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CreateRatioCore",
    platforms: [
        .iOS(.v18),
        .macOS(.v15)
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
